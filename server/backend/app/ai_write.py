"""POST /api/ai-write：用服务器自带的 LLM 写润色模式（名称、摘要、提示词）。

桌面端在服务器模式、AI 来源是「SayIt 服务器」时用它；用户自己配了 AI 服务时走本机，不经过这里。
提示词由客户端给，和 /ws/transcribe 的 system_prompt 同一个口径，服务器不加任何措辞。

几条约束：

- 和润色共用 guard 的额度（按 token 记，长度上限也一样），再加一道自己的次数限制：
  这里不需要音频就能调模型，不限次数等于一个免费的文本接口。
- **失败要返回错误，不能返回原文。** LLMEngine.polish 失败时把输入原样交回（润色时这是对的），
  这里照搬的话，用户会看到自己那句描述被当成「写好的提示词」。
- 日志只记长度和用量，不记描述和提示词。
"""
from __future__ import annotations

import dataclasses
import logging
from uuid import uuid4

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from .llm import LLMEngine
from .netutil import legacy_ip_key, request_ip_override, xff_of
from .quota import LANE_LIVE
from .ratelimit import KeyedWindowLimiter

logger = logging.getLogger("sayit.ai_write")

router = APIRouter()

MAX_TEXT_CHARS = 4000
# 元提示词加上用户选作底稿的那份提示词。guard 的 max_system_prompt_chars 更小时以它为准
MAX_SYSTEM_PROMPT_CHARS = 20_000
# 写一整份提示词要输出几百字，润色用的 15 秒不够。客户端等 60 秒，这里要先到，才有明确的错误可报
WRITE_TIMEOUT_SEC = 50

# 一个人反复改描述重新生成，一小时二十来次顶天了
_limiter = KeyedWindowLimiter(window_sec=3600, limit=30)


def _err(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": code, "message": message})


def _make_engine(profile) -> LLMEngine:
    """同一份 LLM 配置，只把超时放长。单独建一个，不去改润色在用的那个实例。"""
    return LLMEngine(dataclasses.replace(
        profile,
        **{
            name: max(getattr(profile, name), WRITE_TIMEOUT_SEC)
            for name in ("azure_timeout", "openai_timeout", "groq_timeout", "ollama_timeout")
        },
    ))


@router.post("/api/ai-write")
async def post_ai_write(request: Request):
    # 延迟导入避开和 main 的循环导入（asr_corrections 同样这么取）
    from . import main as _main

    if not _main.cfg.llm.enabled or _main.llm_engine is None:
        return _err(503, "llm_unavailable", "This server has no AI model")

    try:
        body = await request.json()
    except ValueError:
        return _err(400, "bad_request", "request body must be a JSON object")
    if not isinstance(body, dict):
        return _err(400, "bad_request", "request body must be a JSON object")
    text, system_prompt, machine_id = (body.get(k) for k in ("text", "system_prompt", "machine_id"))
    if not isinstance(text, str) or not text.strip() or not isinstance(system_prompt, str) or not system_prompt.strip():
        return _err(400, "bad_request", "text and system_prompt are required")
    if len(text) > MAX_TEXT_CHARS or len(system_prompt) > MAX_SYSTEM_PROMPT_CHARS:
        return _err(400, "too_long", "text or system_prompt is too long")
    device = machine_id.strip()[:128] if isinstance(machine_id, str) else ""

    peer = request.client.host if request.client else None
    forwarded = request.headers.get("x-forwarded-for")
    ip = request_ip_override(request) or legacy_ip_key(peer, forwarded)
    if not _limiter.allow(ip):
        return _err(429, "rate_limited", "rate limited")

    budget = _main.guard.ai_budget_for(
        cid=uuid4().hex[:8], peer=peer, forwarded=forwarded, xff=xff_of(request.headers), device=device, lane=LANE_LIVE,
    )
    if budget.ai_blocked(prompt_chars=len(system_prompt)):
        return _err(429, "quota", "AI quota exceeded")

    engine = _make_engine(_main.cfg.llm)
    try:
        result, ms, debug = await engine.polish(text, system_prompt)
    finally:
        await engine.close()
    usage = debug.get("usage") or {}
    budget.charge_ai(int(usage.get("input_tokens") or 0) + int(usage.get("output_tokens") or 0))

    failed = bool(debug.get("error") or debug.get("skipped"))
    logger.info(
        "ai-write ok=%s text_len=%d prompt_len=%d out_len=%d ms=%d",
        not failed, len(text), len(system_prompt), 0 if failed else len(result), ms,
    )
    if failed:
        return _err(502, "llm_failed", "The AI model did not respond")
    return {"text": result, "elapsed_ms": ms}
