"""入口校验和资源上限：客户端发来的东西不能撑爆单卡、磁盘或日志。"""
from __future__ import annotations

import asyncio
import concurrent.futures
import io
import json
import logging
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import numpy as np

from backend.app import asr as asr_mod
from backend.app import diagnostics, main
from backend.app.config import GuardConfig, GuardPaceConfig, TelemetryConfig
from backend.app.guard import Guard, NonLiveBudget
from backend.app.logging_setup import _SingleLineFormatter


class StartFrameTests(unittest.TestCase):
    def test_system_prompt_must_be_a_string(self):
        self.assertIsNone(main._normalize_system_prompt([{"type": "image_url", "image_url": "http://x"}]))
        self.assertEqual(len(main._normalize_system_prompt("p" * 200_000)), main._MAX_SYSTEM_PROMPT_CHARS)

    def test_client_meta_is_truncated_and_cleaned(self):
        meta = main._normalize_client_meta({"user_name": "a\nb\r" + "x" * 1000, "device_id": {"nested": 1}})
        self.assertNotIn("\n", meta["user_name"])
        self.assertLessEqual(len(meta["user_name"]), main._META_FIELD_MAX)
        self.assertEqual(meta["device_id"], "")

    def test_window_title_and_exe_path_follow_collect_switches(self):
        cfg = main.cfg
        fields = {name: getattr(cfg, name) for name in cfg.__dataclass_fields__}
        fields["telemetry"] = TelemetryConfig(collect_window_title=False, collect_exe_path=False)
        with patch.object(main, "cfg", cfg.__class__(**fields)):
            ctx = main._normalize_app_context(
                {"window_title": "secret doc", "exe_path": "C:/x.exe", "process_name": "x.exe"}
            )
        self.assertEqual((ctx["window_title"], ctx["exe_path"], ctx["process_name"]), ("", "", "x.exe"))

    def test_upload_token_command_is_gone(self):
        self.assertNotIn("request_upload_token", Path(main.__file__).read_text(encoding="utf-8"))


class AsrQueueTests(unittest.TestCase):
    def _engine(self):
        eng = asr_mod.ASREngine.__new__(asr_mod.ASREngine)
        eng._language, eng._debug = "Chinese", False
        eng._batch_max_size, eng._batch_wait_s = 1, 0.0
        eng._queue, eng._worker_task = asyncio.PriorityQueue(), None
        return eng

    def test_queue_is_bounded(self):
        eng = self._engine()
        eng._ensure_worker = lambda: None

        async def run():
            for i in range(asr_mod._MAX_QUEUED_JOBS):
                eng._queue.put_nowait((0, i, None))
            await eng.transcribe(np.ones(160, dtype=np.float32))

        with self.assertRaises(asr_mod.ASRBusyError):
            asyncio.run(run())

    def test_live_jobs_go_first_and_cancelled_jobs_are_skipped(self):
        eng = self._engine()
        eng._executor = concurrent.futures.ThreadPoolExecutor(1)
        order: list[str] = []

        def fake_batch(inputs):
            order.append(inputs[0][1])
            return [("ok", {})]

        async def run():
            audio = np.ones(1600, dtype=np.float32)
            eng._ensure_worker = lambda: None  # 先把任务都排上，再启动 worker
            bulk = [asyncio.create_task(eng.transcribe(audio, context=f"bulk{i}", priority=1)) for i in range(2)]
            gone = asyncio.create_task(eng.transcribe(audio, context="gone", priority=0))
            live = asyncio.create_task(eng.transcribe(audio, context="live", priority=0))
            await asyncio.sleep(0.01)
            gone.cancel()
            await asyncio.sleep(0)
            eng._transcribe_batch_sync = fake_batch
            worker = asyncio.create_task(eng._worker_loop())
            await asyncio.gather(live, *bulk)
            worker.cancel()

        asyncio.run(run())
        eng._executor.shutdown()
        self.assertEqual(order, ["live", "bulk0", "bulk1"])


class NonLiveRateTests(unittest.TestCase):
    def test_budget_refills_at_real_time(self):
        b = NonLiveBudget(burst_ms=600_000)
        self.assertIsNone(b.take("ip", 300_000, now=0))
        self.assertIsNone(b.take("ip", 300_000, now=0))
        self.assertEqual(b.take("ip", 30_000, now=0), 30_000)
        self.assertIsNone(b.take("ip", 30_000, now=30.0))
        self.assertIsNone(b.take("other", 30_000, now=30.0))

    def test_single_recording_longer_than_burst_passes_when_full(self):
        b = NonLiveBudget(burst_ms=600_000)
        self.assertIsNone(b.take("ip", 900_000, now=0))
        self.assertIsNotNone(b.take("ip", 1_000, now=1.0))

    def _connection(self, mode: str):
        cfg = GuardConfig(
            present=True, pace=GuardPaceConfig(mode=mode, max_ratio=2.0, grace_sec=5),
            trusted_proxies=["127.0.0.0/8"], use_real_ip=True,
        )
        guard = Guard(cfg)
        conn = guard.connection(cid="c", peer="127.0.0.1", forwarded=None, xff="10.0.0.9", is_web_demo=False)
        conn.check_start(source="history_reprocess", client_meta={}, compare=False, sid=None)
        return conn

    def test_history_reprocess_is_limited_only_when_pace_is_enforced(self):
        for mode, rejected in (("enforce", True), ("log", False), ("off", False)):
            conn = self._connection(mode)
            self.assertIsNone(conn.check_stop(audio_ms=600_000, ptt_hold_ms=None))
            second = conn.check_stop(audio_ms=60_000, ptt_hold_ms=None)
            self.assertEqual(second is not None, rejected, mode)
            if second is not None:
                self.assertEqual(second.payload["code"], "quota")


class DiagnosticsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="sayit-diag-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def test_oversized_json_is_not_parsed(self):
        big = self.tmp / "timeline.json"
        big.write_text("[" + ",".join(["{}"] * 1_000_000) + "]")
        self.assertEqual(diagnostics._safe_json_load(big), {})
        small = self.tmp / "manifest.json"
        small.write_text(json.dumps({"systemInfo": {"appVersion": "1.0"}}))
        self.assertEqual(diagnostics._safe_json_load(small)["systemInfo"]["appVersion"], "1.0")

    def test_non_dict_manifest_does_not_crash_index(self):
        (self.tmp / "extracted").mkdir()
        (self.tmp / "extracted" / "manifest.json").write_text("[1, 2]")
        (self.tmp / "extracted" / "summary.json").write_text('{"summary": "x"}')
        self.assertIsNone(diagnostics._build_index("t" * 32, self.tmp, 10)["app_version"])

    def test_sibling_prefix_path_is_rejected(self):
        dest = self.tmp / "extracted"
        dest.mkdir()
        zpath = self.tmp / "evil.zip"
        with zipfile.ZipFile(zpath, "w") as z:
            z.writestr("../extracted_evil/x.txt", "x")
        with self.assertRaises(diagnostics.DiagnosticsArchiveError):
            diagnostics._extract_zip(zpath, dest)


class LogTests(unittest.TestCase):
    def test_log_lines_cannot_be_forged(self):
        buf = io.StringIO()
        handler = logging.StreamHandler(buf)
        handler.setFormatter(_SingleLineFormatter("%(levelname)s %(message)s"))
        log = logging.getLogger("sayit.test.inject")
        log.addHandler(handler)
        log.propagate = False
        self.addCleanup(log.removeHandler, handler)
        log.warning("user=%s", "x\n2026-01-01 00:00:00 ERROR forged")
        self.assertEqual(buf.getvalue().count("\n"), 1)


if __name__ == "__main__":
    unittest.main()
