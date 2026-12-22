"""POST /api/ai-write：用服务器自带的 LLM 写润色模式。不发真实请求，引擎换成假的。"""
from __future__ import annotations

import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient

from backend.app import ai_write, main
from backend.app.config import GuardAiBudgetConfig, GuardConfig
from backend.app.guard import Guard
from backend.app.ratelimit import KeyedWindowLimiter

BODY = {"text": "make it a polite email", "system_prompt": "Write a preset", "machine_id": "sayit-test"}
OK = ("Name: Email", 12, {"provider": "openai", "usage": {"input_tokens": 100, "output_tokens": 50}})


class AiWriteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = MagicMock(polish=AsyncMock(return_value=OK), close=AsyncMock())
        self._patch(main, "llm_engine", object())
        self._patch(main.cfg.llm, "enabled", True)
        self._patch(main, "guard", Guard(GuardConfig()))
        self._patch(ai_write, "_limiter", KeyedWindowLimiter(window_sec=3600, limit=3))
        self._patch(ai_write, "_make_engine", lambda _profile: self.engine)
        self.client = TestClient(main.app, client=("127.0.0.1", 50000))

    def _patch(self, target, name, value) -> None:
        p = patch.object(target, name, value)
        p.start()
        self.addCleanup(p.stop)

    def test_returns_what_the_model_wrote(self) -> None:
        r = self.client.post("/api/ai-write", json=BODY)
        self.assertEqual((r.status_code, r.json()), (200, {"text": "Name: Email", "elapsed_ms": 12}))
        self.engine.polish.assert_awaited_once_with(BODY["text"], BODY["system_prompt"])
        self.engine.close.assert_awaited_once()

    def test_model_failure_is_an_error_not_the_original_text(self) -> None:
        self.engine.polish.return_value = (BODY["text"], 0, {"error": "ReadTimeout", "usage": {}})
        r = self.client.post("/api/ai-write", json=BODY)
        self.assertEqual(r.status_code, 502)
        self.assertNotIn(BODY["text"], r.text)

    def test_server_without_llm(self) -> None:
        self._patch(main, "llm_engine", None)
        self.assertEqual(self.client.post("/api/ai-write", json=BODY).status_code, 503)
        self.assertFalse(self.client.get("/healthz").json()["ai_write"])
        self.engine.polish.assert_not_awaited()

    def test_healthz_advertises_the_endpoint(self) -> None:
        self.assertTrue(self.client.get("/healthz").json()["ai_write"])

    def test_bad_input_never_reaches_the_model(self) -> None:
        for body in ([], {}, {**BODY, "text": " "}, {**BODY, "system_prompt": ["x"]},
                     {**BODY, "text": "x" * (ai_write.MAX_TEXT_CHARS + 1)}):
            with self.subTest(body=str(body)[:40]):
                self.assertEqual(self.client.post("/api/ai-write", json=body).status_code, 400)
        self.assertEqual(self.client.post("/api/ai-write", content=b"\xff").status_code, 400)
        self.engine.polish.assert_not_awaited()

    def test_rate_limit(self) -> None:
        codes = [self.client.post("/api/ai-write", json=BODY).status_code for _ in range(4)]
        self.assertEqual(codes, [200, 200, 200, 429])

    def test_shares_the_polish_token_budget(self) -> None:
        budget = GuardAiBudgetConfig(mode="enforce", device_tokens=150, ip_tokens=0)
        self._patch(main, "guard", Guard(GuardConfig(present=True, ai_budget=budget)))
        self.assertEqual(self.client.post("/api/ai-write", json=BODY).status_code, 200)
        r = self.client.post("/api/ai-write", json=BODY)
        self.assertEqual((r.status_code, r.json()["error"]), (429, "quota"))
        self.assertEqual(self.engine.polish.await_count, 1)

    def test_writing_gets_a_longer_timeout_than_polishing(self) -> None:
        profile = main.cfg.llm
        before = profile.openai_timeout
        engine = _real_make_engine(profile)
        self.assertGreaterEqual(engine._cfg.openai_timeout, ai_write.WRITE_TIMEOUT_SEC)
        self.assertEqual(profile.openai_timeout, before)


_real_make_engine = ai_write._make_engine


if __name__ == "__main__":
    unittest.main()
