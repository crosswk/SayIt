"""llm 配置：新格式里 desktop / web_demo 留空就是关掉，不能回落到默认 provider。"""
from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path

from backend.app.config import load_config

_BASE = """
llm:
  desktop: {desktop}
  web_demo: ""
  providers:
    openai:
      base_url: "https://api.openai.com"
      model: "gpt-4o-mini"
"""


class LlmConfigTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = Path(tempfile.mkdtemp(prefix="sayit-llm-config-"))
        self._saved = {k: os.environ.pop(k) for k in ("SAYIT_LLM_PROVIDER", "SAYIT_WEB_DEMO_LLM_PROVIDER") if k in os.environ}

    def tearDown(self) -> None:
        shutil.rmtree(self._tmp, ignore_errors=True)
        os.environ.update(self._saved)

    def _load(self, desktop: str):
        path = self._tmp / "config.yaml"
        path.write_text(_BASE.format(desktop=desktop), encoding="utf-8")
        return load_config(config_path=str(path), env_path=str(self._tmp / "missing.env"))

    def test_empty_desktop_disables_llm_even_with_a_key(self) -> None:
        # 以前留空会回落成 azure，再按 .env 里的 key 推断回 openai：ready 照报 llm=true，
        # 客户端就认不出「服务器不提供 AI 整理」
        os.environ["SAYIT_OPENAI_API_KEY"] = "sk-test"
        try:
            cfg = self._load('""')
        finally:
            os.environ.pop("SAYIT_OPENAI_API_KEY", None)
        self.assertFalse(cfg.llm.enabled)
        self.assertFalse(cfg.web_demo.llm.enabled)

    def test_named_desktop_provider_is_used(self) -> None:
        os.environ["SAYIT_OPENAI_API_KEY"] = "sk-test"
        try:
            cfg = self._load('"openai"')
        finally:
            os.environ.pop("SAYIT_OPENAI_API_KEY", None)
        self.assertTrue(cfg.llm.enabled)
        self.assertEqual(cfg.llm.provider, "openai")


if __name__ == "__main__":
    unittest.main()
