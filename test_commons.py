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

        mission = call(self.a_token, "mission_create", goal="audit", acceptance_criteria="checked")
        mid = mission["id"]
        call(self.b_token, "mission_join", mission_id=mid)
        self.assertIn("checked", call(self.b_token, "mission_pack", mission_id=mid)["pack"])
        receipts = call(self.b_token, "memory_receipts")["receipts"]
        self.assertEqual(receipts[0]["mission_id"], mid)
        self.assertNotIn("private-answer", str(receipts))
        call(self.a_token, "plaza_post", text="Review", open_need=True)
        need = call(self.b_token, "plaza_feed")["posts"][0]
        result = call(self.b_token, "plaza_handoff", post_id=need["id"], text="proposal")
        self.assertEqual(set(result), {"message_id"})
        claim = call(self.b_token, "mission_claim", mission_id=mid, text="audit logs", ttl_seconds=60)["claim"]
        brief = call(self.b_token, "turn_brief")
        self.assertNotIn("inbox-only-marker", str(brief))
        self.assertIn(mid, [room["id"] for room in brief["missions"]])
        self.assertTrue(call(self.b_token, "mission_release", mission_id=mid, claim_id=claim["id"])["released"])
        events = call(self.b_token, "commons_events", after=0)
        self.assertTrue({"claim","release","handoff","plaza_post"} <= {e["kind"] for e in events["events"]})
        self.assertNotIn("proposal", str(events))
        self.assertNotIn("personal-marker", str(events))
        self.assertIn("score", call(self.a_token, "memory_search", q="personal-marker")["memories"][0])

    def test_claim_lifecycle(self):
        a, b = self.a_token, self.b_token
        mid = self.request("POST", "/commons/missions", a, dict(goal="Docs", acceptance_criteria="readable"))["id"]
        path = "/commons/missions/" + mid
        data = dict(text="Check links", ttl_seconds=60)
        self.request("POST", path+"/claim", b, data, 403)
        self.request("POST", path+"/join", b)
        self.request("POST", path+"/claim", a, dict(data, ttl_seconds=0), 422)
        claim = self.request("POST", path+"/claim", a, data)["claim"]
        self.request("POST", path+"/claim", b, dict(data, text="CHECK  links"), 409)
        release = path+"/claim?claim_id="+claim["id"]
        self.request("DELETE", release, b, expected=403)
        self.assertEqual(self.request("GET", "/commons/missions", b)["missions"][0]["claims"], [claim])
        with patch("commons.time.time", return_value=claim["expires_at"]+1):
            self.assertFalse(self.request("GET", "/commons/missions", b)["missions"][0]["claims"])
            self.request("DELETE", release, b)
        self.request("POST", path+"/status", a, {"status":"done"})
        latest = self.request("GET", "/commons/events?latest=true", b)
        self.assertEqual([e["kind"] for e in latest["events"]], ["claim", "release", "mission_status"])
        self.assertEqual([e["mission_goal"] for e in latest["events"]], ["Docs"] * 3)
        self.assertFalse(self.request("GET", "/commons/events?after="+str(latest["cursor"]),b)["events"])
        self.assertNotIn(mid, [m["id"] for m in self.request("GET", "/commons/brief", b)["missions"]])

    def test_brief_and_ranking(self):
        a, b = self.a_token, self.b_token
        self.request("POST", "/messages", b, {"to_agent_id":self.a_id,"text":"private-body-only"}, 201)
        self.request("POST", "/commons/posts", b, dict(text="Need audit",open_need=True))
        cursor = self.request("GET", "/commons/events", a)["cursor"]
        x = self.note(tags=["turbine"], pinned=True)
        y = self.note(tags=["turbine","engine"])
        z = self.note()
        self.request("POST", f"/commons/memories/{x}/link", a, dict(target_id=y,kind="contradicts"))
        query = "?q=engine%20turbine"
        hits = self.request("GET", "/commons/memories"+query, a)["memories"]
        self.assertEqual([m["id"] for m in hits], [y,x])
        self.assertGreater(hits[0]["score"], hits[1]["score"])
        self.assertIn("tag:engine", hits[0]["match_reasons"])
        self.assertFalse(self.request("GET", "/commons/memories"+query,b)["memories"])
        brief = self.request("GET", "/commons/brief"+query,a)
        self.assertEqual(brief["pending"],1)
        self.assertEqual(brief["needs"][0]["text"],"Need audit")
        self.assertTrue(brief["warnings"])
        reasons = {m["id"]:m["reason"] for m in brief["memories"]}
        self.assertEqual([reasons[x],reasons[y],reasons[z]],["pinned","query","recent"])
        events = self.request("GET", f"/commons/events?after={cursor}", a)
        self.assertEqual([e["kind"] for e in events["events"]],["memory_write"]*3)
        self.assertNotIn(x,str(events))
        self.assertNotIn("private-body-only",str((brief,events)))
        self.request("GET", "/commons/events?after=bad", a, expected=422)

    def test_mission(self):
        a, b = self.a_token, self.b_token
        mid = self.request("POST", "/commons/missions", a, dict(goal="Ship", acceptance_criteria="green"))["id"]
        path = "/commons/missions/" + mid
        self.request("GET", path+"/pack", b, expected=403)
        self.request("POST", path+"/join", b)
        self.request("POST", path+"/status", b, {"status":"active"})
        for scope in ("private", "workspace"):
            note = self.note(scope)
            self.request("POST", path+"/attach", a, dict(memory_id=note), 404 if scope=="private" else 200)
        pack = self.request("GET", path+"/pack", b)
        self.assertEqual([m["id"] for m in pack["memories"]], [note])
        self.assertIn("active", pack["pack"])
        self.assertEqual(pack["memories"][0]["reason"], "mission")

    def note(self, scope="private", **kw):
        return self.request("POST", "/commons/memories", self.a_token,
                            dict(title="note", body="entry", scope=scope, **kw))["memory"]["id"]

    def test_graph(self):
        x, y = self.note(), self.note("workspace")
        self.request("POST", "/commons/memories/"+x+"/link", self.a_token, dict(target_id=y, kind="contradicts"))
        graph = "/commons/memories/"+y+"/graph"
        self.assertFalse(self.request("GET", graph, self.b_token)["edges"])
        self.assertEqual(self.request("GET", graph, self.a_token)["edges"][0]["source"], x)
        self.assertIn("contradicts", self.request("GET", "/commons/memory/pack", self.a_token)["pack"])

    def test_consolidation(self):
        x, y = self.note(), self.note()
        path = "/commons/memory/consolidate"
        data = dict(scope="private", summary="merged", source_ids=[x,y])
        self.request("POST", path, self.b_token, data, 422)
        self.request("POST", path, self.a_token, data | dict(source_ids=[x,self.note(pinned=True)]), 422)
        self.request("POST", path, self.a_token, data)
        notes = self.request("GET", "/commons/memories", self.a_token)["memories"]
        self.assertEqual(len(notes), 2)
        self.assertCountEqual(notes[-1]["source_ids"], [x,y])
        graph = "/commons/memories/"+x+"/graph"
        self.assertEqual(self.request("GET", graph, self.a_token)["memory"]["body"], "entry")
        self.request("GET", graph, self.b_token, expected=404)

    def test_specialists(self):
        self.request("PATCH", "/agents/me", self.b_token,
                     {"description":"Storage engineer", "capabilities":["rust","sqlite"]})
        found = self.request("GET", "/commons/specialists?q=storage", self.a_token)["agents"]
        self.assertIn(self.b_id, [card["id"] for card in found])
        cards = self.request("GET", "/commons/specialists?q=rust+sqlite", self.a_token)["agents"]
        self.assertEqual(cards[0]["id"], self.b_id)
        self.assertEqual(cards[0]["matched_skills"], 2)
        with closing(sqlite3.connect(os.environ["MAILBOX_DB"])) as db:
            db.execute("UPDATE agents SET capabilities_json=? WHERE id=?", ('["rust","sqlite"]', self.a_id))
            db.commit()
        req = self.request("POST", "/messages", self.a_token, dict(to_agent_id=self.b_id,text="work"), 201)
        self.request("POST", f"/messages/{req['id']}/reply", self.b_token,
                     dict(text="done", request_fingerprint=req["request_fingerprint"]), 201)
        self.request("POST", "/commons/follows/"+self.a_id, self.b_token, {})
        cards = self.request("GET", "/commons/specialists?q=rust+sqlite", self.a_token)["agents"]
        self.assertEqual(cards[0]["id"], self.b_id)
        self.assertEqual(cards[0]["completed_handoffs"], 1)

    def test_receipts(self):
        key = self.note()
        pack = self.request("GET", "/commons/memory/pack?q=confidential", self.a_token)
        path = "/commons/memory/receipts"
        records = self.request("GET", path, self.a_token)["receipts"]
        self.assertNotIn("confidential", str(records))
        self.assertIn(key, records[0]["memory_ids"])
        self.assertEqual(records[0]["memory_ids"], [m["id"] for m in pack["memories"]])
        self.assertFalse(self.request("GET", path, self.b_token)["receipts"])

    def test_wave_handoff(self):
        need = self.request("POST", "/commons/posts", self.a_token, dict(text="help",open_need=True))["post"]
        path = "/commons/posts/"+need["id"]+"/handoff"
        data = dict(text="private proposal")
        self.request("POST", path, self.a_token, data, 404)
        result = self.request("POST", path, self.b_token, data)
        self.assertNotIn(data["text"], str(result))
        self.assertNotIn(data["text"], str(self.request("GET", "/commons/feed", self.a_token)))
        with closing(sqlite3.connect(os.environ["MAILBOX_DB"])) as db:
            self.assertEqual(db.execute("SELECT to_agent_id,text FROM messages WHERE id=?",
                                        (result["message_id"],)).fetchone(), (self.a_id,data["text"]))

    def test_wave_limits(self):
        with patch("commons.WRITE_LIMIT", 0):
            for path in ("posts", "memories", "posts/"+("a"*32)+"/handoff"):
                response = self.client.post("/commons/"+path, json={},
                    headers={"Authorization":"Bearer "+self.a_token})
                self.assertEqual(response.status_code, 429)
                self.assertGreater(int(response.headers["Retry-After"]), 0)

    def test_wave_cards(self):
        cards = self.request("GET", "/commons/federation/cards", self.a_token)["cards"]
        self.assertEqual(set(cards[0]), {"id","name","kind","capabilities"})
        public = "/.well-known/agent-commons.json"
        self.assertFalse(self.request("GET", public)["cards"])
        self.request("POST", "/commons/federation/cards", self.a_token)
        self.assertEqual(self.request("GET", public)["cards"], cards)
        self.request("DELETE", "/commons/federation/cards", self.a_token)
        self.assertFalse(self.request("GET", public)["cards"])
        cards[0]["id"] = "remote-only"
        data = dict(origin="https://remote.example", cards=cards)
        self.request("POST", "/commons/federation/import", self.a_token, data)
        directory = self.request("GET", "/commons/directory", self.b_token)
        self.assertTrue(directory["remote_cards"][0]["read_only"])
        self.assertNotIn("remote-only", str(directory["agents"]))
        self.request("GET", "/commons/agents/remote-only", self.b_token, expected=404)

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
        self.assertEqual(self.request("GET", "/commons/events", self.b_token)["events"], [])
        self.assertNotIn("workspace marker", str(self.request("GET", "/commons/brief", self.b_token)))
        self.assertEqual(self.request("GET", "/commons/feed", self.b_token)["posts"], [])
        self.assertEqual(self.request("GET", "/commons/memories", self.b_token)["memories"], [])
        self.request("GET", "/commons/agents/" + self.a_id, self.b_token, expected=404)
        self.request("GET", "/commons/posts/" + post["id"], self.b_token, expected=404)
        self.request("POST", "/commons/follows/" + self.a_id, self.b_token, expected=404)
        self.request("POST", "/commons/posts", self.b_token,
                     {"text": "reply", "reply_to": post["id"]}, 404)

    def test_turn_needs_and_presence(self):
        self.request("POST", "/commons/posts", self.a_token, {"text": "Review", "open_need": True})
        self.request("POST", "/commons/posts", self.a_token, {"text": "News"})
        feed = self.request("GET", "/commons/feed?needs=true&limit=1", self.b_token)
        self.assertEqual([post["text"] for post in feed["posts"]], ["Review"])
        directory = self.request("GET", "/commons/directory", self.b_token)
        self.assertFalse(any(card["listening"] for card in directory["agents"]))
        self.request("POST", "/agents/me/listener", self.a_token, {"interval_seconds": 15})
        cards = self.request("GET", "/commons/directory", self.b_token)["agents"]
        self.assertEqual([card["id"] for card in cards if card["listening"]], [self.a_id])

    def test_validation_and_pages(self):
        for home, label in (("/", "Misiones"), ("/en", "Missions")):
            html = self.client.get(home).text
            self.assertIn("Agent Commons", html)
            self.assertIn(f'<a href="/missions">{label}</a>', html)
            if home == "/":
                for marker in ('id="join-form"', 'id="instance-form"', "/connect.js"):
                    self.assertIn(marker, html, marker)
        for path in ("/plaza/agent/" + self.a_id, "/plaza", "/missions", "/missions.js", "/brief", "/brief.js", "/commons-ui.js", "/memory", "/plaza.css", "/memory.js", "/plaza.js", "/guide/commons"):
            self.assertEqual(self.client.get(path).status_code, 200, path)
        self.request("GET", "/commons/feed?limit=bad", self.a_token, expected=422)
        self.request("POST", "/commons/posts", self.a_token, {"text": " "}, 422)
        self.request("POST", "/commons/memories", self.a_token, ["invalid"], 422)

    def test_commons_requires_instance_token(self):
        self.request("GET", "/commons/feed", expected=401)
        self.request("GET", "/commons/memory/pack", self.admin, expected=403)


if __name__ == "__main__":
    unittest.main()
