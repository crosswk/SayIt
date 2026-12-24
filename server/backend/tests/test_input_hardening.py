"""start 帧参数校验、ASR 批次隔离、隐私开关解析。"""
from __future__ import annotations

import asyncio
import shutil
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import numpy as np

from backend.app import asr as asr_mod
from backend.app import main
from backend.app.config import load_config


class StartFrameValidationTests(unittest.TestCase):
    def test_language_rejects_non_strings_and_junk(self) -> None:
        self.assertIsNone(main._normalize_language(123))
        self.assertIsNone(main._normalize_language(["zh"]))
        self.assertIsNone(main._normalize_language("zh-CN; DROP"))
        self.assertIsNone(main._normalize_language("x" * 25))
        self.assertEqual(main._normalize_language(" zh "), "zh")
        self.assertEqual(main._normalize_language("Chinese"), "Chinese")
        self.assertEqual(main._normalize_language("中文"), "中文")
        # "" 原来就表示自动识别，保留
        self.assertEqual(main._normalize_language(""), "")

    def test_hotwords_are_capped(self) -> None:
        self.assertIsNone(main._normalize_hotwords("a b c"))
        self.assertIsNone(main._normalize_hotwords(None))
        self.assertEqual(main._normalize_hotwords([]), [])
        self.assertEqual(main._normalize_hotwords([1, None, " SayIt ", "a\x00b", ""]), ["SayIt", "ab"])

        many = main._normalize_hotwords([f"w{i}" for i in range(5000)])
        self.assertEqual(len(many), main._MAX_HOTWORDS)

        long_words = main._normalize_hotwords(["x" * 500] * 100)
        self.assertTrue(all(len(w) == main._MAX_HOTWORD_LEN for w in long_words))
        self.assertLessEqual(len(" ".join(long_words)), main._MAX_HOTWORDS_CHARS)


class _FakeEngine(asr_mod.ASREngine):
    """Skips model loading; a job with language "bad" makes the model call raise."""

    def __init__(self) -> None:  # noqa: D401 - deliberately no super().__init__
        self._language = "Chinese"
        self._debug = False
        self._batch_max_size = 8
        self._batch_wait_s = 0.05
        self._executor = ThreadPoolExecutor(max_workers=1)
        self._queue = asyncio.Queue()
        self._worker_task = None
        self.call_sizes: list[int] = []

    def _transcribe_batch_sync(self, items):
        self.call_sizes.append(len(items))
        if any(lang == "bad" for _, _, lang in items):
            raise ValueError("Unsupported language: bad")
        return [(f"ok:{lang}", {}) for _, _, lang in items]


class AsrLanguageAndBatchIsolationTests(unittest.TestCase):
    def test_unsupported_language_falls_back_to_default(self) -> None:
        engine = object.__new__(asr_mod.ASREngine)
        engine._language = "Chinese"
        supported = {"chinese": "Chinese", "english": "English", "japanese": "Japanese"}
        with patch.object(asr_mod, "_supported_languages", return_value=supported):
            self.assertEqual(engine._resolve_language("xx"), "Chinese")
            self.assertEqual(engine._resolve_language("en"), "English")
            self.assertEqual(engine._resolve_language("japanese"), "Japanese")
            self.assertIsNone(engine._resolve_language("auto"))
            self.assertEqual(engine._resolve_language(None), "Chinese")
        # 没有 qwen_asr（如 FireRed）时不做白名单校验
        with patch.object(asr_mod, "_supported_languages", return_value={}):
            self.assertEqual(engine._resolve_language("xx"), "xx")

    def test_one_bad_job_does_not_fail_the_batch(self) -> None:
        engine = _FakeEngine()
        audio = np.zeros(1600, dtype=np.float32)

        async def run():
            try:
                return await asyncio.gather(
                    engine.transcribe(audio, language="a"),
                    engine.transcribe(audio, language="bad"),
                    engine.transcribe(audio, language="b"),
                    return_exceptions=True,
                )
            finally:
                await engine.close()

        good1, bad, good2 = asyncio.run(run())
        # 三条确实进了同一批，批次失败后逐条重试
        self.assertEqual(engine.call_sizes[0], 3)
        self.assertEqual(engine.call_sizes[1:], [1, 1, 1])
        self.assertEqual(good1[0], "ok:a")
        self.assertEqual(good2[0], "ok:b")
        self.assertIsInstance(bad, ValueError)


class PrivacySwitchTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = Path(tempfile.mkdtemp(prefix="sayit-cfg-test-"))
        self.addCleanup(shutil.rmtree, self._tmp, ignore_errors=True)

    def _load(self, body: str):
        path = self._tmp / "config.yaml"
        path.write_text(body, encoding="utf-8")
        return load_config(config_path=str(path), env_path=str(self._tmp / "missing.env"))

    def test_quoted_false_turns_collection_off(self) -> None:
        cfg = self._load('telemetry:\n  collect_window_title: "false"\n  collect_exe_path: "no"\n')
        self.assertFalse(cfg.telemetry.collect_window_title)
        self.assertFalse(cfg.telemetry.collect_exe_path)

    def test_real_bools_and_true_strings(self) -> None:
        cfg = self._load('telemetry:\n  collect_window_title: false\n  collect_exe_path: "yes"\n')
        self.assertFalse(cfg.telemetry.collect_window_title)
        self.assertTrue(cfg.telemetry.collect_exe_path)

    def test_unrecognized_or_empty_means_off(self) -> None:
        with self.assertLogs("sayit.config", level="WARNING"):
            cfg = self._load('telemetry:\n  collect_window_title: "maybe"\n  collect_exe_path:\n')
        self.assertFalse(cfg.telemetry.collect_window_title)
        self.assertFalse(cfg.telemetry.collect_exe_path)

    def test_missing_keeps_default(self) -> None:
        cfg = self._load("telemetry:\n  enabled: true\n")
        self.assertTrue(cfg.telemetry.collect_window_title)
        self.assertTrue(cfg.telemetry.collect_exe_path)


if __name__ == "__main__":
    unittest.main()
