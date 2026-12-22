"""模板市场的公开接口：投稿、列表、我的分享、撤回。审核直接改库模拟。"""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.app import preset_templates
from backend.app.db import Database

BODY = {
    "machine_id": "sayit-author", "app_version": "0.2.9", "locale": "zh-CN", "name": "周报", "description": "整理成周报",
    "said": "嗯这周做了两件事", "written": "本周完成两件事", "system_prompt": "整理成周报\n只输出结果", "author": "小明", "icon": "chart",
}


class PresetTemplateTests(unittest.TestCase):
    def setUp(self) -> None:
        self._dir = Path(tempfile.mkdtemp(prefix="sayit-templates-"))
        self.db = Database(str(self._dir / "t.sqlite3"))
        self.db.initialize()
        app = FastAPI()
        app.state.database = self.db
        app.include_router(preset_templates.router)
        self.client = TestClient(app)

    def tearDown(self) -> None:
        self.db.close()
        shutil.rmtree(self._dir, ignore_errors=True)

    def _submit(self, **changes):
        return self.client.post("/api/preset-templates", json={**BODY, **changes})

    def _set(self, template_id: str, status: str, note: str = "") -> None:
        self.db.execute(
            "UPDATE preset_templates SET status = ?, review_note = ?, approved_at = 1 WHERE template_id = ?",
            (status, note, template_id),
        )

    def _listed(self, locale: str = "zh-CN") -> list[dict]:
        return self.client.get("/api/preset-templates", params={"locale": locale}).json()["items"]

    def _mine(self, machine_id: str = "sayit-author") -> list[dict]:
        return self.client.post("/api/preset-templates/mine", json={"machine_id": machine_id}).json()["items"]

    def test_only_approved_templates_are_public(self) -> None:
        template_id = self._submit().json()["template_id"]
        self.assertRegex(template_id, preset_templates.TEMPLATE_ID_RE)
        self.assertEqual(self._listed(), [])
        self._set(template_id, "rejected")
        self.assertEqual(self._listed(), [])
        self._set(template_id, "approved")
        [item] = self._listed()
        self.assertEqual((item["name"], item["author"], item["icon"], item["system_prompt"]), ("周报", "小明", "chart", BODY["system_prompt"]))
        self.assertEqual(self._listed("en"), [])

    def test_public_list_never_leaks_who_submitted(self) -> None:
        self._set(self._submit().json()["template_id"], "approved")
        response = self.client.get("/api/preset-templates")
        self.assertNotIn("sayit-author", response.text)
        self.assertEqual(
            set(response.json()["items"][0]),
            {"template_id", "name", "description", "icon", "said", "written", "system_prompt", "author"},
        )

    def test_author_sees_status_and_the_reason_only_when_rejected(self) -> None:
        template_id = self._submit().json()["template_id"]
        self._set(template_id, "approved", "internal")
        self.assertEqual([(i["status"], i["review_note"]) for i in self._mine()], [("approved", "")])
        self._set(template_id, "rejected", "太短了")
        self.assertEqual([(i["status"], i["review_note"]) for i in self._mine()], [("rejected", "太短了")])
        self.assertEqual(self._mine("someone-else"), [])

    def test_withdraw_takes_it_down_and_clears_the_text(self) -> None:
        template_id = self._submit().json()["template_id"]
        self._set(template_id, "approved")
        url = f"/api/preset-templates/{template_id}/withdraw"
        self.assertEqual(self.client.post(url, json={"machine_id": "someone-else"}).status_code, 404)
        self.assertEqual(len(self._listed()), 1)
        self.assertEqual(self.client.post(url, json={"machine_id": "sayit-author"}).status_code, 200)
        self.assertEqual((self._listed(), self._mine()), ([], []))
        row = self.db.fetch_one("SELECT system_prompt, author FROM preset_templates")
        self.assertEqual((row["system_prompt"], row["author"]), ("", ""))

    def test_same_prompt_twice_is_refused_until_it_was_rejected(self) -> None:
        template_id = self._submit().json()["template_id"]
        self.assertEqual((self._submit().status_code, self._submit().json()["error"]), (409, "already_submitted"))
        self._set(template_id, "rejected")
        self.assertEqual(self._submit().status_code, 200)

    def test_daily_limit_counts_withdrawn_ones(self) -> None:
        for n in range(preset_templates.MAX_PER_DEVICE_PER_DAY):
            template_id = self._submit(system_prompt=f"p{n}").json()["template_id"]
            self.client.post(f"/api/preset-templates/{template_id}/withdraw", json={"machine_id": "sayit-author"})
        self.assertEqual(self._submit(system_prompt="one more").status_code, 429)
        self.assertEqual(self._submit(system_prompt="one more", machine_id="other").status_code, 200)

    def test_ip_limit(self) -> None:
        with patch.object(preset_templates, "MAX_PER_IP_PER_DAY", 2):
            codes = [self._submit(machine_id=f"m{n}").status_code for n in range(3)]
        self.assertEqual(codes, [200, 200, 429])

    def test_bad_input(self) -> None:
        for changes in ({"name": "  "}, {"said": ""}, {"system_prompt": "x" * 10_001}, {"name": ["x"]}, {"locale": "fr"},
                        {"machine_id": ""}, {"icon": "<svg>"}, {"icon": 1}, {"description": "a\x00b"}):
            with self.subTest(changes=str(changes)[:40]):
                self.assertEqual(self._submit(**changes).status_code, 400)
        self.assertEqual(self.client.post("/api/preset-templates", content=b"\xff").status_code, 400)
        self.assertEqual(self.client.post("/api/preset-templates", json=[]).status_code, 400)

    def test_counts_adds_for_approved_only(self) -> None:
        template_id = self._submit().json()["template_id"]
        url = f"/api/preset-templates/{template_id}/added"
        self.client.post(url, json={})
        self._set(template_id, "approved")
        self.client.post(url, json={})
        self.assertEqual(self.db.fetch_one("SELECT add_count FROM preset_templates")["add_count"], 1)


if __name__ == "__main__":
    unittest.main()
