"""使用真实 HTTP 和临时目录验证发布客户端，不接入模型或真实凭据。"""
import hashlib
import http.server
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import tempfile
import threading
import unittest
from unittest import mock
import zipfile

SCRIPT = Path(__file__).with_name("pixelshort_production.py")
spec = importlib.util.spec_from_file_location("production_client", SCRIPT)
client = importlib.util.module_from_spec(spec)
spec.loader.exec_module(client)


def package(extra=None):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("pixelshort-production/SKILL.md", "production skill")
        archive.writestr("pixelshort-production/scripts/pixelshort_production.py", SCRIPT.read_bytes())
        for name, content in (extra or {}).items():
            archive.writestr(name, content)
    return data.getvalue()


class ProductionClientTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.env = mock.patch.dict(os.environ, {
            "XDG_CONFIG_HOME": str(self.root / "config"),
            "PIXELSHORT_PRODUCTION_TOKEN": "test-production-token",
        })
        self.env.start()
        self.archive = package()
        self.calls = []
        self.fail_call = False
        self.redirect = False
        test = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                test.calls.append(("GET", self.path, self.headers.get("Authorization")))
                if test.redirect and self.path == "/artifact":
                    self.send_response(302)
                    self.send_header("Location", "https://other.example/secret")
                    self.end_headers()
                    return
                if self.path.endswith("/latest"):
                    return self.respond({"code": 0, "data": test.manifest()})
                if self.path.endswith(".zip"):
                    return self.respond(test.archive)
                return self.respond(b"video")

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                test.calls.append(("POST", self.path, self.headers.get("Authorization"), body))
                if test.fail_call:
                    self.send_response(503)
                    self.end_headers()
                    return
                self.respond({"code": 0, "data": {"runId": "run-1", "nextCursor": 7}})

            def respond(self, data):
                content = data if isinstance(data, bytes) else json.dumps(data).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.site = "http://127.0.0.1:%d" % self.server.server_address[1]
        self.client = client.Client(self.site)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.env.stop()
        self.temp.cleanup()

    def manifest(self):
        sha = hashlib.sha256(self.archive).hexdigest()
        script = SCRIPT.read_bytes()
        return {"name": client.NAME, "version": sha[:16], "apiVersion": 1,
                "minApiVersion": 1, "maxApiVersion": 1,
                "sha256": sha, "size": len(self.archive),
                "downloadUrl": client.API + "/skill/releases/" + sha[:16] + ".zip",
                "installerUrl": client.API + "/skill/install.py",
                "installerSha256": client.digest(script), "installerSize": len(script)}

    def test_real_install_update_preserves_extras_and_refuses_local_edits(self):
        target = self.root / "skills" / client.NAME
        installed = self.client.install(target)
        self.assertFalse(installed["connectionVerified"])
        self.assertTrue(target.is_symlink())
        first = target.resolve()
        (target / "notes.txt").write_text("user file")
        self.archive = package({"pixelshort-production/references/new.md": "new"})
        self.client.install(target)
        self.assertNotEqual(first, target.resolve())
        self.assertEqual((target / "notes.txt").read_text(), "user file")
        (target / "SKILL.md").write_text("local change")
        previous = target.resolve()
        with self.assertRaisesRegex(RuntimeError, "本地修改"):
            self.client.install(target)
        self.assertEqual(target.resolve(), previous)
        self.assertTrue(all(c[0] == "GET" and c[2] is None for c in self.calls))

    def test_corrupt_and_incompatible_update_keep_installed_version(self):
        target = self.root / "skill"
        self.client.install(target)
        previous = target.resolve()
        manifest = self.manifest()
        manifest["sha256"] = "0" * 64
        manifest["version"] = "0" * 16
        with mock.patch.object(self.client, "manifest", return_value=manifest):
            with self.assertRaisesRegex(RuntimeError, "SHA256"):
                self.client.install(target)
        incompatible = self.manifest()
        incompatible["minApiVersion"] = 2
        with self.assertRaisesRegex(RuntimeError, "不兼容"):
            client.validate_manifest(incompatible)
        self.assertEqual(previous, target.resolve())

    def test_traversal_symlink_duplicate_and_bomb_are_rejected(self):
        cases = ["../outside", "pixelshort-production/../../outside",
                 "/pixelshort-production/absolute", "pixelshort-production/evil\\path"]
        for name in cases:
            self.archive = package({name: "bad"})
            with self.subTest(name=name), self.assertRaises(RuntimeError):
                client.unpack_package(self.archive, self.manifest(), self.root / "unpack")
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as archive:
            entry = zipfile.ZipInfo("pixelshort-production/link")
            entry.create_system = 3
            entry.external_attr = (stat.S_IFLNK | 0o777) << 16
            archive.writestr(entry, "/outside")
        self.archive = data.getvalue()
        with self.assertRaises(RuntimeError):
            client.unpack_package(self.archive, self.manifest(), self.root / "link")
        self.archive = package()
        with mock.patch.object(client, "MAX_UNPACKED", 1):
            with self.assertRaisesRegex(RuntimeError, "体积"):
                client.unpack_package(self.archive, self.manifest(), self.root / "bomb")

    def test_unknown_start_reuses_key_after_client_restart(self):
        self.fail_call = True
        arguments = {"previewId": "preview-1", "digest": "preview-digest"}
        with self.assertRaises(RuntimeError):
            self.client.call("start", arguments)
        key = self.calls[-1][3]["arguments"]["idempotencyKey"]
        state = client.read_json(self.client.state_path())
        self.assertEqual(next(iter(state["requests"].values()))["status"], "unknown")
        self.fail_call = False
        restarted = client.Client(self.site)
        restarted.call("start", arguments)
        self.assertEqual(key, self.calls[-1][3]["arguments"]["idempotencyKey"])
        self.assertEqual(self.calls[-1][2], "Bearer test-production-token")
        with self.assertRaisesRegex(RuntimeError, "恢复键"):
            restarted.call("start", {**arguments, "idempotencyKey": "another"})
        state = client.read_json(restarted.state_path())
        self.assertEqual(state["lastRunId"], "run-1")
        self.assertEqual(state["cursors"]["run-1"], 7)
        with mock.patch.dict(os.environ, {"PIXELSHORT_PRODUCTION_TOKEN": "other-token"}):
            self.assertEqual(client.read_json(restarted.state_path()), {})

    def test_no_cross_origin_or_redirect_bearer(self):
        with self.assertRaisesRegex(RuntimeError, "跨站点"):
            self.client.request("https://other.example/file", binary=True)
        self.assertEqual(self.calls, [])
        self.redirect = True
        with self.assertRaisesRegex(RuntimeError, "重定向"):
            self.client.request("/artifact", binary=True)
        self.assertEqual(len(self.calls), 1)

    def test_parallel_starts_share_one_persisted_key(self):
        errors = []
        def start():
            try:
                client.Client(self.site).call("start", {"previewId": "preview-1", "digest": "same-intent"})
            except Exception as exc:
                errors.append(exc)
        threads = [threading.Thread(target=start) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(errors, [])
        keys = [call[3]["arguments"]["idempotencyKey"] for call in self.calls if call[0] == "POST"]
        self.assertEqual(len(keys), 2)
        self.assertEqual(keys[0], keys[1])

    def test_interrupted_atomic_switch_keeps_previous_version(self):
        target = self.root / "skill"
        self.client.install(target)
        previous = target.resolve()
        self.archive = package({"pixelshort-production/references/new.md": "new"})
        replace = client.os.replace
        def interrupt(source, destination):
            if Path(destination) == target:
                raise OSError("simulated interruption")
            return replace(source, destination)
        with mock.patch.object(client.os, "replace", side_effect=interrupt):
            with self.assertRaises(OSError):
                self.client.install(target)
        self.assertEqual(previous, target.resolve())
        self.assertEqual((target / "SKILL.md").read_text(), "production skill")

    def test_user_file_collision_and_old_managed_file_removal(self):
        target = self.root / "skill"
        self.archive = package({"pixelshort-production/references/old.md": "old"})
        self.client.install(target)
        self.archive = package()
        self.client.install(target)
        self.assertFalse((target / "references/old.md").exists())
        (target / "user.txt").write_text("retain")
        previous = target.resolve()
        self.archive = package({"pixelshort-production/user.txt": "conflict"})
        with self.assertRaisesRegex(RuntimeError, "冲突"):
            self.client.install(target)
        self.assertEqual(previous, target.resolve())
        self.assertEqual((target / "user.txt").read_text(), "retain")

    def test_reject_manage_tools_and_conflicting_site(self):
        with self.assertRaises(ValueError):
            self.client.call("admin_delete", {})
        target = self.root / "skill"
        self.client.install(target)
        metadata = target.resolve() / ".managed.json"
        value = client.read_json(metadata)
        value["site"] = "https://other.example"
        client.atomic_json(metadata, value)
        with self.assertRaisesRegex(RuntimeError, "其他站点"):
            self.client.install(target)

    def test_current_contract_rejects_old_fields_and_unavailable_amend(self):
        for tool, arguments, message in [
            ("start", {"digest": "d", "request": {}}, "previewId"),
            ("review", {"runId": "r", "approve": True}, "approved"),
            ("list", {"limit": 20}, "分页"),
            ("events", {"runId": "r", "limit": 20}, "100"),
        ]:
            with self.subTest(tool=tool), self.assertRaisesRegex(RuntimeError, message):
                self.client.call(tool, arguments)
        with self.assertRaises(ValueError):
            self.client.call("production_amend", {})
        self.assertEqual(self.calls, [])
        self.client.call("review", {"runId": "r", "episodeId": "ep", "revision": 2, "approved": False})
        sent = self.calls[-1][3]
        self.assertEqual(sent["tool"], "production_review")
        self.assertIs(sent["arguments"]["approved"], False)
        self.assertNotIn("approve", sent["arguments"])

    def test_direct_download_is_bounded_and_cloud_redirect_stays_refused(self):
        self.assertEqual(self.client.request("/artifact", binary=True, maximum=5), b"video")
        with self.assertRaisesRegex(RuntimeError, "体积"):
            self.client.request("/artifact", binary=True, maximum=4)
        self.redirect = True
        with self.assertRaisesRegex(RuntimeError, "云存储"):
            self.client.request("/artifact", binary=True, maximum=5)
        self.assertEqual(len(self.calls), 3)


if __name__ == "__main__":
    unittest.main()
