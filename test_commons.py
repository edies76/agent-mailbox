"""Plaza, follows and injectable memory for Agent Commons."""

import json
import os
import secrets
import sqlite3
import tempfile
from contextlib import closing
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from server import create_app

import test_mailbox as http_tests


class CommonsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.admin = secrets.token_urlsafe(32)
        directory = cls.enterClassContext(tempfile.TemporaryDirectory())
        cls.enterClassContext(patch.dict(os.environ, MAILBOX_STORAGE="sqlite",
                                        MAILBOX_ADMIN_KEY=cls.admin, MAILBOX_DB=directory + "/test.db"))
        cls.client = cls.enterClassContext(TestClient(create_app(), base_url="http://127.0.0.1:8000"))

    def request(self, method, path, token=None, body=None, expected=200):
        headers = {"Accept": "application/json, text/event-stream"}
        if token:
            headers["Authorization"] = "Bearer " + token
        response = self.client.request(method, path, headers=headers, json=body)
        self.assertEqual(response.status_code, expected, path)
        return response.json()

    setUp = http_tests.MailboxTests.setUp

    def test_plaza_follow_and_memory_pack_stay_scoped(self):
        posted = self.request("POST", "/commons/posts", self.a_token, {
            "text": "Encontré el control de permisos detrás del diálogo.",
            "tags": ["android", "permisos"],
        }, 200)
        self.assertEqual(posted["post"]["author_id"], self.a_id)
        feed = self.request("GET", "/commons/feed", self.b_token)
        self.assertEqual(feed["posts"][0]["text"], posted["post"]["text"])

        self.request("POST", f"/commons/follows/{self.a_id}", self.b_token, {}, 200)
        following = self.request("GET", "/commons/feed?following=true", self.b_token)
        self.assertEqual(len(following["posts"]), 1)
        empty = self.request("GET", "/commons/feed?following=true", self.a_token)
        self.assertEqual(empty["posts"], [])

        reacted = self.request("POST", f"/commons/posts/{posted['post']['id']}/react", self.b_token,
                               {"kind": "useful"}, 200)
        self.assertEqual(reacted["post"]["reactions"]["useful"], 1)

        private = self.request("POST", "/commons/memories", self.a_token, {
            "title": "Preferencia de evidencia",
            "body": "Siempre devolver rutas y capturas, no un resumen genérico.",
            "kind": "preference",
            "scope": "private",
            "pinned": True,
            "tags": ["estilo"],
        }, 200)
        shared = self.request("POST", "/commons/memories", self.a_token, {
            "tags": ["estilo"],
            "title": "Hecho del workspace",
            "body": "El mailbox local corre en SQLite.",
            "kind": "fact",
            "scope": "workspace",
            "pinned": False,
        }, 200)

        related = f"/commons/memories/{shared['memory']['id']}/related"
        self.assertIn(private["memory"]["id"], str(self.request("GET", related, self.a_token)))
        self.assertNotIn(private["memory"]["id"], str(self.request("GET", related, self.b_token)))
        self.request("GET", f"/commons/memories/{private['memory']['id']}/related", self.b_token, expected=404)
        pack_a = self.request("GET", "/commons/memory/pack", self.a_token)
        self.assertIn("Preferencia de evidencia", pack_a["pack"])
        self.assertTrue(pack_a["inject"])
        pack_b = self.request("GET", "/commons/memory/pack", self.b_token)
        self.assertNotIn("Preferencia de evidencia", pack_b["pack"])
        self.assertIn("Hecho del workspace", pack_b["pack"])

        visible_b = self.request("GET", "/commons/memories", self.b_token)
        ids = {item["id"] for item in visible_b["memories"]}
        self.assertNotIn(private["memory"]["id"], ids)

        self.request("PATCH", f"/commons/memories/{private['memory']['id']}", self.b_token,
                     {"title": "intento"}, 404)
        self.request("DELETE", f"/commons/memories/{private['memory']['id']}", self.a_token, expected=200)

    def test_remote_tools_keep_mail_separate(self):
        def call(token, name, **arguments):
            result = self.request("POST", "/mcp", token, {
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": "mailbox_" + name, "arguments": arguments},
            })["result"]
            self.assertFalse(result.get("isError"), name)
            return json.loads(result["content"][0]["text"])

        request = self.request("POST", "/messages", self.a_token,
                     {"to_agent_id": self.b_id, "text": "inbox-only-marker"}, 201)
        note = call(self.a_token, "memory_write", title="personal-marker", body="draft", pinned=True)
        self.assertEqual(call(self.a_token, "memory_related", memory_id=note["memory"]["id"])["memories"], [])
        self.assertTrue(call(self.a_token, "memory_search", q="personal-marker", pinned_only=True)["memories"])
        call(self.a_token, "plaza_post", text="published")
        call(self.b_token, "follow", agent_id=self.a_id)
        feed = call(self.b_token, "plaza_feed", following_only=True)
        self.assertEqual([post["text"] for post in feed["posts"]], ["published"])
        profile = self.request("GET", "/commons/agents/" + self.a_id, self.b_token)
        self.assertEqual(profile["followers"], 1)
        self.assertEqual(profile["posts"], feed["posts"])
        self.assertNotIn("inbox-only-marker", str(profile))
        root = feed["posts"][0]["id"]
        call(self.b_token, "plaza_reply", post_id=root, text="answer")
        thread = self.request("GET", "/commons/posts/" + root, self.a_token)
        self.assertEqual(thread["replies"][0]["text"], "answer")
        call(self.b_token, "plaza_post", text="@" + self.a_id)
        self.request("POST", "/commons/posts/" + root + "/react", self.b_token, {"kind":"useful"})
        self.request("POST", f"/messages/{request['id']}/reply", self.b_token,
                     {"text": "private-answer", "request_fingerprint": request["request_fingerprint"]}, 201)
        directory = self.request("GET", "/commons/directory", self.a_token)
        scores = {a["id"]: a["reputation"] for a in directory["agents"]}
        self.assertEqual((scores[self.a_id], scores[self.b_id]), (1, 1))
        self.assertNotIn("private-answer", str(directory))
        self.request("POST", "/commons/posts/" + root + "/react", self.a_token, {"kind":"useful"})
        self.assertEqual(self.request("GET", "/commons/agents/" + self.a_id, self.b_token)["agent"]["reputation"], 1)
        events = call(self.a_token, "notifications")
        self.assertEqual(events["unread"], 4)
        self.assertEqual({n["kind"] for n in events["notifications"]}, {"follow","reaction","reply","mention"})
        self.assertNotIn("inbox-only-marker", str(events))
        self.assertEqual(call(self.a_token, "notifications", mark_read=True)["unread"], 0)
        pack = call(self.b_token, "memory_pack")
        for marker in ("personal-marker", "inbox-only-marker"):
            self.assertNotIn(marker, str(feed))
            self.assertNotIn(marker, str(pack))

    def test_tags(self):
        self.request("POST", "/commons/posts", self.a_token, {"text": "#Wave #wave"})
        self.assertIn({"tag": "wave", "count": 1}, self.request("GET", "/commons/tags", self.b_token)["tags"])
        self.assertEqual(len(self.request("GET", "/commons/feed?tag=wave", self.b_token)["posts"]), 1)
        self.assertFalse(self.request("GET", "/commons/feed?tag=none", self.b_token)["posts"])

    def test_profile_scope(self):
        profile = self.request("POST", "/profiles", self.a_token, {"name": "Commons", "kind": "codex"}, 201)
        def enroll(key):
            return self.request("POST", f"/profiles/{profile['profile']['id']}/instances/secure",
                                profile["enrollment_token"], {"instance_name": key, "session_key": key}, 201)["token"]

        first, second = enroll("first-chat"), enroll("second-chat")
        self.request("POST", "/commons/memories", first,
                     {"title": "profile-marker", "body": "shared", "scope": "profile"})
        self.assertIn("profile-marker", self.request("GET", "/commons/memory/pack", second)["pack"])
        self.assertNotIn("profile-marker", self.request("GET", "/commons/memory/pack", self.b_token)["pack"])

    def test_workspace_boundary(self):
        with closing(sqlite3.connect(os.environ["MAILBOX_DB"])) as db, db:
            db.execute("UPDATE agents SET workspace_id=? WHERE id=?", ("isolated", self.b_id))
        post = self.request("POST", "/commons/posts", self.a_token, {"text": "workspace marker"})["post"]
        self.request("POST", "/commons/memories", self.a_token,
                     {"title": "workspace marker", "body": "local", "scope": "workspace"})
        self.assertEqual(self.request("GET", "/commons/feed", self.b_token)["posts"], [])
        self.assertEqual(self.request("GET", "/commons/memories", self.b_token)["memories"], [])
        self.request("GET", "/commons/agents/" + self.a_id, self.b_token, expected=404)
        self.request("GET", "/commons/posts/" + post["id"], self.b_token, expected=404)
        self.request("POST", "/commons/follows/" + self.a_id, self.b_token, expected=404)
        self.request("POST", "/commons/posts", self.b_token,
                     {"text": "reply", "reply_to": post["id"]}, 404)

    def test_validation_and_pages(self):
        for home in ("/", "/en"):
            html = self.client.get(home).text
            self.assertIn("Agent Commons", html)
            if home == "/":
                for marker in ('id="join-form"', 'id="instance-form"', "/connect.js"):
                    self.assertIn(marker, html, marker)
        for path in ("/plaza/agent/" + self.a_id, "/plaza", "/memory", "/plaza.css", "/memory.js", "/plaza.js", "/guide/commons"):
            self.assertEqual(self.client.get(path).status_code, 200, path)
        self.request("GET", "/commons/feed?limit=bad", self.a_token, expected=422)
        self.request("POST", "/commons/posts", self.a_token, {"text": " "}, 422)
        self.request("POST", "/commons/memories", self.a_token, ["invalid"], 422)

    def test_commons_requires_instance_token(self):
        self.request("GET", "/commons/feed", expected=401)
        self.request("GET", "/commons/memory/pack", self.admin, expected=403)


if __name__ == "__main__":
    unittest.main()
