"""Diagnostics report upload and indexing endpoints."""

from __future__ import annotations

import io
import json
import re
import secrets
import shutil
import time
import zipfile
from collections import OrderedDict
from pathlib import Path

from fastapi import APIRouter, File, Request, UploadFile
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .netutil import request_ip_override
from .errors import public_error_message
from .ratelimit import KeyedWindowLimiter

router = APIRouter()

DIAGNOSTICS_DIR = Path(__file__).resolve().parents[2] / "runtime" / "diagnostics_reports"
# parents=True 不能省：干净检出里没有 server/runtime（整目录 gitignore），
# 少了它就在 import 阶段抛 FileNotFoundError —— 表现是整个后端起不来 / 测试收集失败。
DIAGNOSTICS_DIR.mkdir(parents=True, exist_ok=True)

MAX_ZIP_SIZE = 50 * 1024 * 1024
MAX_TOTAL_UNZIPPED_SIZE = 80 * 1024 * 1024
MAX_TOTAL_DISK_USAGE = 500 * 1024 * 1024  # 500MB total cap
MAX_ZIP_ENTRIES = 200

# Upload rate limit: per-IP, max uploads per window
_UPLOAD_RATE_WINDOW = 3600  # 1 hour
_UPLOAD_RATE_MAX = 5
# 原来是 defaultdict(list)，换 IP（XFF 可伪造）就只增不减；KeyedWindowLimiter 带清理和条数上限
_upload_limiter = KeyedWindowLimiter(window_sec=_UPLOAD_RATE_WINDOW, limit=_UPLOAD_RATE_MAX)

# One-time upload tokens. The WebSocket command that issued them was removed (2026-12-10): no
# client used it, the token was optional anyway, and an unthrottled issuer could stall the event
# loop. The store stays bounded and O(1) per call in case a caller is added back.
_upload_tokens: "OrderedDict[str, float]" = OrderedDict()  # token -> expiry, oldest first
_UPLOAD_TOKEN_TTL = 300  # 5 minutes
_MAX_UPLOAD_TOKENS = 1000
# The JSON files we parse out of a package are small; anything bigger is not parsed.
_MAX_JSON_BYTES = {"manifest.json": 256 * 1024, "summary.json": 256 * 1024, "timeline.json": 2 * 1024 * 1024}

_TICKET_ID_RE = re.compile(r"^[a-f0-9]{32}$")


class DiagnosticsArchiveError(ValueError):
    """我们自己的压缩包校验失败。提示是固定文字、不含内部信息，可以原样返回给客户端。"""


def _client_ip(request: Request) -> str:
    # guard.use_real_ip 生效时用按可信代理解析的 IP；否则下面是原来的取法（XFF 最左值，可被伪造）
    real = request_ip_override(request)
    if real is not None:
        return real
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _check_upload_rate(ip: str) -> bool:
    return _upload_limiter.allow(ip)


def _total_disk_usage() -> int:
    if not DIAGNOSTICS_DIR.exists():
        return 0
    return sum(f.stat().st_size for f in DIAGNOSTICS_DIR.rglob("*") if f.is_file())


def create_upload_token() -> str:
    """Create a one-time upload token. Called from WebSocket handler."""
    now = time.time()
    while _upload_tokens and (next(iter(_upload_tokens.values())) < now or len(_upload_tokens) >= _MAX_UPLOAD_TOKENS):
        _upload_tokens.popitem(last=False)
    token = secrets.token_hex(16)
    _upload_tokens[token] = now + _UPLOAD_TOKEN_TTL
    return token


def _consume_token(token: str | None) -> bool:
    if not token:
        return False
    expiry = _upload_tokens.pop(token, None)
    if expiry is None:
        return False
    return time.time() < expiry


def _safe_json_load(path: Path):
    """Parse one of the package's small JSON files; missing, oversized or malformed -> {}."""
    limit = _MAX_JSON_BYTES.get(path.name, 256 * 1024)
    try:
        if not path.is_file() or path.stat().st_size > limit:
            return {}
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _as_dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def _build_index(ticket_id: str, save_dir: Path, zip_size: int) -> dict:
    manifest = _as_dict(_safe_json_load(save_dir / "extracted" / "manifest.json"))
    summary = _as_dict(_safe_json_load(save_dir / "extracted" / "summary.json"))
    timeline = _safe_json_load(save_dir / "extracted" / "timeline.json")

    return {
        "ticket_id": ticket_id,
        "status": "received",
        "received_at": int(time.time()),
        "zip_size": zip_size,
        "app_version": _as_dict(manifest.get("systemInfo")).get("appVersion"),
        "platform": _as_dict(manifest.get("systemInfo")).get("platform"),
        "issue_window_label": manifest.get("issueWindowLabel"),
        "summary": {
            "errors": _as_dict(summary.get("summary")).get("errors"),
            "warnings": _as_dict(summary.get("summary")).get("warnings"),
            "files_scanned": summary.get("filesScanned"),
            "timeline_entries": summary.get("totalTimelineEntries"),
        },
        "latest_timeline": timeline[-5:] if isinstance(timeline, list) else [],
    }


def _extract_zip(zip_path: Path, dest_dir: Path) -> None:
    with zipfile.ZipFile(zip_path, "r") as archive:
        infos = archive.infolist()
        if len(infos) > MAX_ZIP_ENTRIES:
            raise DiagnosticsArchiveError("Too many files in diagnostics archive")

        total_size = sum(info.file_size for info in infos)
        if total_size > MAX_TOTAL_UNZIPPED_SIZE:
            raise DiagnosticsArchiveError("Diagnostics archive is too large after extraction")

        root = dest_dir.resolve()
        for info in infos:
            extracted_path = (dest_dir / info.filename).resolve()
            # is_relative_to, not a string prefix: "/x/extracted_evil" starts with "/x/extracted"
            if not extracted_path.is_relative_to(root):
                raise DiagnosticsArchiveError("Unsafe file path in diagnostics archive")

        archive.extractall(dest_dir)


@router.post("/api/diagnostics")
async def upload_diagnostics(request: Request, diagnostics: UploadFile = File(...)):
    # Token auth (optional for now — if token provided, validate it)
    auth = request.headers.get("authorization", "")
    token = auth.removeprefix("Bearer ").strip() if auth.startswith("Bearer ") else None
    if token and not _consume_token(token):
        return JSONResponse(status_code=401, content={"error": "Invalid or expired upload token"})

    # Rate limit by IP
    ip = _client_ip(request)
    if not _check_upload_rate(ip):
        return JSONResponse(status_code=429, content={"error": "Upload rate limit exceeded (max 5 per hour)"})

    if not diagnostics.filename or not diagnostics.filename.lower().endswith(".zip"):
        return JSONResponse(status_code=400, content={"error": "Only .zip diagnostics packages are accepted"})

    content = await diagnostics.read()
    if len(content) > MAX_ZIP_SIZE:
        return JSONResponse(status_code=413, content={"error": "Diagnostics package exceeds 50MB"})

    # Disk usage cap: count what the package will occupy after extraction, not just the zip
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as probe:
            unpacked = sum(i.file_size for i in probe.infolist())
    except zipfile.BadZipFile:
        unpacked = 0
    if _total_disk_usage() + len(content) + min(unpacked, MAX_TOTAL_UNZIPPED_SIZE) > MAX_TOTAL_DISK_USAGE:
        return JSONResponse(status_code=507, content={"error": "Diagnostics storage full"})

    ticket_id = secrets.token_hex(16)
    save_dir = DIAGNOSTICS_DIR / ticket_id
    save_dir.mkdir(exist_ok=True)

    zip_path = save_dir / "diagnostics.zip"
    zip_path.write_bytes(content)

    extracted_dir = save_dir / "extracted"
    if extracted_dir.exists():
        shutil.rmtree(extracted_dir)
    extracted_dir.mkdir(exist_ok=True)

    try:
        # extraction and JSON parsing are CPU-bound: keep them off the event loop
        await run_in_threadpool(_extract_zip, zip_path, extracted_dir)
        index = await run_in_threadpool(_build_index, ticket_id, save_dir, len(content))
        (save_dir / "index.json").write_text(
            json.dumps(index, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        return JSONResponse(
            status_code=200,
            content={
                "ticket_id": ticket_id,
                "message": "Diagnostics package received",
                "size": len(content),
                "index": index["summary"],
            },
        )
    except Exception as exc:
        # index.json 会被状态查询接口原样返回，所以这里和响应一样不能放异常原文。
        # 我们自己的校验提示与"不是 zip"是固定文字，照常返回；其余异常给编号，原文进日志。
        if isinstance(exc, DiagnosticsArchiveError):
            status, error_code, message, ref = 400, "invalid_archive", str(exc), None
        elif isinstance(exc, zipfile.BadZipFile):
            status, error_code, message, ref = 400, "bad_zip", "Not a valid zip file", None
        else:
            message, ref = public_error_message(exc, where="diagnostics_upload", sid=ticket_id)
            status, error_code = 500, "internal"
        record = {
            "ticket_id": ticket_id,
            "status": "invalid",
            "error_code": error_code,
            "error": message,
            "received_at": int(time.time()),
            "zip_size": len(content),
        }
        if ref:
            record["ref"] = ref
        # a rejected package is not kept: only its index.json stays for the status lookup
        shutil.rmtree(extracted_dir, ignore_errors=True)
        zip_path.unlink(missing_ok=True)
        (save_dir / "index.json").write_text(
            json.dumps(record, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        return JSONResponse(
            status_code=status,
            content={"error": message, "ticket_id": ticket_id},
        )


@router.get("/api/diagnostics/{ticket_id}")
async def get_diagnostics_status(ticket_id: str):
    # Validate ticket_id format to prevent path traversal
    if not _TICKET_ID_RE.fullmatch(ticket_id):
        return JSONResponse(status_code=400, content={"error": "Invalid ticket ID format"})

    report_dir = (DIAGNOSTICS_DIR / ticket_id).resolve()
    if not report_dir.is_relative_to(DIAGNOSTICS_DIR.resolve()):
        return JSONResponse(status_code=400, content={"error": "Invalid ticket ID"})

    index_path = report_dir / "index.json"
    if not report_dir.exists() or not index_path.exists():
        return JSONResponse(status_code=404, content={"error": "Ticket not found"})

    return JSONResponse(status_code=200, content=_safe_json_load(index_path))
