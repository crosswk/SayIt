"""模板市场：用户分享的润色模式。投稿 → 管理员审核 → 公开展示。

公开的只有审核通过的，且只给展示要用的字段；设备号、IP 任何接口都不外传。
审核改的就是这张表的 status，不在这个文件里。

几条约束：

- **没有账号，投稿人用设备号认。** 「我的分享」和撤回都比对它，所以列表接口绝不能带出设备号。
- **投稿内容是要发给模型执行的提示词**，别人写的东西会处理用户说的每一句话，所以必须先审后上，
  没有「先上架再抽查」这条路。
- 撤回时清掉正文，行留着：限流按行数算，删了就等于「投完撤回」可以无限刷。
- 日志只记长度，不记内容。
"""
from __future__ import annotations

import logging
import re
import secrets
import time
import weakref

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse

from .db import Database
from .netutil import legacy_ip_key, request_ip_override

logger = logging.getLogger("sayit.preset_templates")

router = APIRouter(prefix="/api/preset-templates")

STATUS_PENDING = "pending"
STATUS_APPROVED = "approved"
STATUS_REJECTED = "rejected"
STATUS_WITHDRAWN = "withdrawn"

LOCALES = ("zh-CN", "en")

# 字段 → (最大字数, 是否必填)。客户端的上限写在 client/src/services/templateMarket.ts，这里放宽一点
FIELDS: dict[str, tuple[int, bool]] = {
    "name": (40, True),
    "description": (120, True),
    "said": (1000, True),
    "written": (1000, True),
    "system_prompt": (10_000, True),
    "author": (40, False),
}
_MULTILINE = {"said", "written", "system_prompt"}

# 同一台设备一天 5 份、同时最多 10 份在排队；同一 IP 一天 20 份
_DAY_MS = 86_400_000
MAX_PER_DEVICE_PER_DAY = 5
MAX_PER_IP_PER_DAY = 20
MAX_PENDING_PER_DEVICE = 10
MAX_LISTED = 300

TEMPLATE_ID_RE = re.compile(r"^[0-9a-f]{16}$")
# 图标是客户端内置的那套 SVG 的代号，这里只管形状，不维护名单：新版本加了图标，服务器不用跟着改
_ICON_RE = re.compile(r"^[a-z0-9-]{1,32}$")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_PUBLIC_COLUMNS = "template_id, name, description, icon, said, written, system_prompt, author"


def _err(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": code, "message": message})


def _get_db(request: Request) -> Database | None:
    """优先 app.state（测试里挂临时库）；线上走 main 的模块级 database，延迟导入避开循环导入。"""
    db = getattr(request.app.state, "database", None)
    if db is not None:
        return db
    from . import main as _main

    return getattr(_main, "database", None)


_schema_ready: "weakref.WeakSet[Database]" = weakref.WeakSet()


def ensure_schema(db: Database) -> None:
    """建表，每个库只跑一次。别处读这张表之前也要调：还没人投过稿时表可能不存在。"""
    if db in _schema_ready:
        return
    db.execute(
        f"""
        CREATE TABLE IF NOT EXISTS preset_templates (
            id {db.dialect.autoincrement_pk},
            template_id TEXT NOT NULL UNIQUE,
            machine_id TEXT NOT NULL,
            client_ip TEXT,
            app_version TEXT,
            locale TEXT NOT NULL,
            name TEXT NOT NULL,
            description TEXT NOT NULL,
            icon TEXT NOT NULL DEFAULT '',
            said TEXT NOT NULL,
            written TEXT NOT NULL,
            system_prompt TEXT NOT NULL,
            author TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending',
            review_note TEXT NOT NULL DEFAULT '',
            add_count INTEGER NOT NULL DEFAULT 0,
            created_at BIGINT NOT NULL,
            updated_at BIGINT NOT NULL,
            approved_at BIGINT
        )
        """
    )
    _schema_ready.add(db)


def clean_fields(body: dict, names: tuple[str, ...] = tuple(FIELDS)) -> tuple[dict[str, str], str | None]:
    """取出并校验文字字段。第二个返回值是错误说明，None 表示通过。审核时改名称、摘要也用它。"""
    out: dict[str, str] = {}
    for name in names:
        limit, required = FIELDS[name]
        raw = body.get(name)
        if raw is None:
            raw = ""
        if not isinstance(raw, str):
            return {}, f"{name} must be a string"
        text = raw.replace("\r\n", "\n").replace("\r", "\n").strip()
        if name not in _MULTILINE:
            text = " ".join(text.split())
        if required and not text:
            return {}, f"{name} is required"
        if len(text) > limit:
            return {}, f"{name} must be at most {limit} chars"
        if _CONTROL_CHARS_RE.search(text):
            return {}, f"{name} must not contain control characters"
        out[name] = text
    return out, None


async def _json_body(request: Request) -> dict | None:
    try:
        body = await request.json()
    except ValueError:
        return None
    return body if isinstance(body, dict) else None


def _machine_id(body: dict) -> str:
    raw = body.get("machine_id")
    return raw.strip()[:128] if isinstance(raw, str) else ""


def _count(db: Database, where: str, params: tuple) -> int:
    row = db.fetch_one(f"SELECT COUNT(*) AS n FROM preset_templates WHERE {where}", params)
    return int((row or {}).get("n") or 0)


@router.get("")
async def list_templates(request: Request, locale: str = Query(default="zh-CN")):
    db = _get_db(request)
    if db is None:
        return _err(503, "storage_unavailable", "Database is not ready")
    ensure_schema(db)
    p = db.dialect.placeholder
    rows = db.fetch_all(
        f"SELECT {_PUBLIC_COLUMNS} FROM preset_templates WHERE status = {p} AND locale = {p}"
        f" ORDER BY approved_at DESC LIMIT {p}",
        (STATUS_APPROVED, locale if locale in LOCALES else LOCALES[0], MAX_LISTED),
    )
    return JSONResponse({"items": [dict(r) for r in rows]}, headers={"Cache-Control": "no-store"})


@router.post("")
async def submit_template(request: Request):
    body = await _json_body(request)
    if body is None:
        return _err(400, "bad_request", "request body must be a JSON object")
    machine_id = _machine_id(body)
    if not machine_id:
        return _err(400, "machine_id_required", "machine_id is required")
    fields, problem = clean_fields(body)
    if problem:
        return _err(400, "bad_request", problem)
    locale = body.get("locale")
    if locale not in LOCALES:
        return _err(400, "bad_request", "unsupported locale")

    icon = body.get("icon") or ""
    if not isinstance(icon, str) or (icon and not _ICON_RE.fullmatch(icon)):
        return _err(400, "bad_request", "invalid icon")

    db = _get_db(request)
    if db is None:
        return _err(503, "storage_unavailable", "Database is not ready")
    ensure_schema(db)
    p = db.dialect.placeholder
    now = int(time.time() * 1000)
    ip = (request_ip_override(request) or legacy_ip_key(
        request.client.host if request.client else None, request.headers.get("x-forwarded-for"),
    ))[:64]

    # 被拒的可以改完再投；同一份提示词还在排队或已经上架就别再收一份
    if _count(
        db, f"machine_id = {p} AND system_prompt = {p} AND status IN ({p}, {p})",
        (machine_id, fields["system_prompt"], STATUS_PENDING, STATUS_APPROVED),
    ):
        return _err(409, "already_submitted", "This prompt has already been submitted")
    if (
        _count(db, f"machine_id = {p} AND created_at > {p}", (machine_id, now - _DAY_MS)) >= MAX_PER_DEVICE_PER_DAY
        or _count(db, f"client_ip = {p} AND created_at > {p}", (ip, now - _DAY_MS)) >= MAX_PER_IP_PER_DAY
        or _count(db, f"machine_id = {p} AND status = {p}", (machine_id, STATUS_PENDING)) >= MAX_PENDING_PER_DEVICE
    ):
        return _err(429, "rate_limited", "Too many submissions")

    template_id = secrets.token_hex(8)
    app_version = body.get("app_version")
    db.execute(
        "INSERT INTO preset_templates (template_id, machine_id, client_ip, app_version, locale, name, description,"
        " icon, said, written, system_prompt, author, status, created_at, updated_at)"
        f" VALUES ({','.join([p] * 15)})",
        (
            template_id, machine_id, ip, app_version[:64] if isinstance(app_version, str) else "", locale,
            fields["name"], fields["description"], icon, fields["said"], fields["written"], fields["system_prompt"],
            fields["author"], STATUS_PENDING, now, now,
        ),
    )
    logger.info(
        "template submitted id=%s machine=%s prompt_len=%d locale=%s",
        template_id, machine_id[:14], len(fields["system_prompt"]), locale,
    )
    return {"template_id": template_id, "status": STATUS_PENDING}


@router.post("/mine")
async def my_templates(request: Request):
    """自己投过的稿和审核结果。用 POST：设备号放进地址栏会被写进访问日志。"""
    machine_id = _machine_id(await _json_body(request) or {})
    if not machine_id:
        return _err(400, "machine_id_required", "machine_id is required")
    db = _get_db(request)
    if db is None:
        return _err(503, "storage_unavailable", "Database is not ready")
    ensure_schema(db)
    p = db.dialect.placeholder
    rows = db.fetch_all(
        f"SELECT {_PUBLIC_COLUMNS}, status, review_note FROM preset_templates"
        f" WHERE machine_id = {p} AND status <> {p} ORDER BY created_at DESC LIMIT 100",
        (machine_id, STATUS_WITHDRAWN),
    )
    items = []
    for row in rows:
        item = dict(row)
        # 备注只在没通过时给投稿人看；通过的那条可能是管理员写给自己的
        if item["status"] != STATUS_REJECTED:
            item["review_note"] = ""
        items.append(item)
    return JSONResponse({"items": items}, headers={"Cache-Control": "no-store"})


@router.post("/{template_id}/withdraw")
async def withdraw_template(template_id: str, request: Request):
    machine_id = _machine_id(await _json_body(request) or {})
    if not machine_id:
        return _err(400, "machine_id_required", "machine_id is required")
    db = _get_db(request)
    if db is None:
        return _err(503, "storage_unavailable", "Database is not ready")
    ensure_schema(db)
    p = db.dialect.placeholder
    row = db.fetch_one(f"SELECT machine_id, status FROM preset_templates WHERE template_id = {p}", (template_id,))
    # 别人的和不存在的回同一个结果，不给人试编号
    if not row or row["machine_id"] != machine_id:
        return _err(404, "not_found", "Template not found")
    if row["status"] != STATUS_WITHDRAWN:
        db.execute(
            "UPDATE preset_templates SET status = " + p + ", name = '', description = '', said = '', written = '',"
            f" system_prompt = '', author = '', updated_at = {p} WHERE template_id = {p}",
            (STATUS_WITHDRAWN, int(time.time() * 1000), template_id),
        )
        logger.info("template withdrawn id=%s", template_id)
    return {"template_id": template_id, "status": STATUS_WITHDRAWN}


@router.post("/{template_id}/added")
async def count_added(template_id: str, request: Request):
    """有人添加了这份模板。只记数，不展示，所以不防刷（全站限流兜着）。"""
    db = _get_db(request)
    if db is None:
        return _err(503, "storage_unavailable", "Database is not ready")
    ensure_schema(db)
    p = db.dialect.placeholder
    db.execute(
        f"UPDATE preset_templates SET add_count = add_count + 1 WHERE template_id = {p} AND status = {p}",
        (template_id, STATUS_APPROVED),
    )
    return {"ok": True}
