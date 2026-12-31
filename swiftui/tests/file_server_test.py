#!/usr/bin/env python3
"""Exercise the same Swift service used by the app, with disposable library data."""
import http.client
import json
import pathlib
import subprocess
import tempfile
import threading
import unittest
from urllib.parse import urlparse

ROOT = pathlib.Path(__file__).resolve().parents[2]


class FileServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.build = tempfile.TemporaryDirectory()
        cls.binary = pathlib.Path(cls.build.name) / "file-server"
        subprocess.run(
            ["xcrun", "swiftc", "-O", "-module-cache-path", str(pathlib.Path(cls.build.name) / "cache"),
             str(ROOT / "swiftui/MapMind/LocalFileServer.swift"),
             str(ROOT / "swiftui/tests/FileServerMain.swift"), "-o", str(cls.binary)],
            check=True,
        )

    @classmethod
    def tearDownClass(cls):
        cls.build.cleanup()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.data = pathlib.Path(self.temp.name) / "data"
        self.start()

    def start(self):
        self.service = subprocess.Popen(
            [str(self.binary), str(self.data), str(ROOT / "dist")], stdout=subprocess.PIPE, text=True,
        )
        url = self.service.stdout.readline().strip()
        self.assertTrue(url, "Swift server failed to start")
        self.port = urlparse(url).port

    def stop(self):
        self.service.terminate()
        self.service.wait(timeout=5)
        self.service.stdout.close()

    def tearDown(self):
        self.stop()
        self.temp.cleanup()

    def request(self, method, path, body=None, headers=None, raw=False):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=8)
        try:
            if body is not None and not raw:
                body = json.dumps(body, ensure_ascii=False).encode()
                headers = {"Content-Type": "application/json", **(headers or {})}
            connection.request(method, path, body=body, headers=headers or {})
            response = connection.getresponse()
            value = response.read()
            if response.getheader("Content-Type", "").startswith("application/json"):
                return response.status, json.loads(value)
            return response.status, value
        finally:
            connection.close()

    @staticmethod
    def sample(title):
        return {"version": 1, "title": title, "layout": "right", "lineStyle": "rounded",
                "root": {"id": "root-topic", "text": "中心主题", "note": "", "color": 0,
                         "side": "right", "children": []}, "free": [],
                "theme": "classic", "extensions": {"unknown": [1, False, None]}}

    def create(self, title):
        status, value = self.request("POST", "/api/maps", self.sample(title))
        self.assertEqual(status, 201)
        self.assertRegex(value["file"], r"^map-\d{8}-\d{6}-[0-9a-f]{4}\.json$")
        self.assertIsInstance(value["modified"], (int, float))
        return value["file"]

    def test_create_update_restart_and_list(self):
        self.assertEqual([p.name for p in self.data.iterdir()], [".trash"])
        self.assertEqual(self.request("GET", "/api/maps"), (200, {"maps": [], "invalid": [], "initialized": False}))
        self.assertEqual(self.request("GET", "/")[0], 200)
        self.assertEqual(self.request("GET", "/assets/index.js")[0], 200)
        self.assertEqual(self.request("HEAD", "/assets/index.css"), (200, b""))
        self.assertEqual(self.request("GET", "/assets/../index.html")[0], 404)
        self.assertEqual(self.request("GET", "/data/private.json")[0], 404)
        first = self.create("第一张")
        second = self.create("第二张")
        self.assertNotEqual(first, second)
        document = self.sample("修改后")
        self.assertEqual(self.request("PUT", f"/api/maps/{first}", document)[0], 200)
        self.stop()
        self.start()
        self.assertEqual(self.request("GET", f"/api/maps/{first}")[1]["document"], document)
        self.assertEqual(sorted(row["title"] for row in self.request("GET", "/api/maps")[1]["maps"]), ["修改后", "第二张"])

    def test_invalid_and_http_boundaries(self):
        (self.data / "broken.json").write_text("{")
        (self.data / "empty.json").write_text("{}")
        (self.data / "private.txt").write_text("ignored")
        listing = self.request("GET", "/api/maps")[1]
        self.assertEqual(sorted(row["file"] for row in listing["invalid"]), ["broken.json", "empty.json"])
        self.assertEqual(self.request("GET", "/api/maps/broken.json")[0], 422)
        self.assertEqual(self.request("GET", "/api/maps/missing.json")[0], 404)
        self.assertEqual(self.request("GET", "/api/maps/..%2Foutside.json")[0], 400)
        self.assertEqual(self.request("POST", "/api/maps", b"{", raw=True)[0], 400)
        self.assertEqual(self.request("POST", "/api/maps", {"version": True})[0], 400)
        self.assertEqual(self.request("GET", "/api/nothing")[0], 404)
        self.assertEqual(self.request("DELETE", "/api/maps")[0], 405)
        self.assertEqual(self.request("POST", "/api/maps", self.sample("External"),
                                      headers={"Origin": "https://example.test"})[0], 403)
        self.assertEqual(self.request("GET", "/api/maps", headers={"Host": "example.test"})[0], 403)
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        connection.request("POST", "/api/maps", headers={"Content-Length": "5000001"})
        self.assertEqual(connection.getresponse().status, 413)
        connection.close()
        content = json.dumps(self.sample("分块")).encode()
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        connection.request("POST", "/api/maps", body=iter([content[:20], content[20:]]), encode_chunked=True)
        self.assertEqual(connection.getresponse().status, 201)
        connection.close()

    def test_trash_restore_purge_and_collisions(self):
        file = self.create("待回收")
        self.assertEqual(self.request("POST", f"/api/maps/{file}/trash")[0], 200)
        self.assertEqual(self.request("GET", "/api/maps")[1]["maps"], [])
        (self.data / file).write_text(json.dumps(self.sample("同名占用")))
        status, restored = self.request("POST", f"/api/trash/{file}/restore")
        self.assertEqual(status, 200)
        self.assertNotEqual(restored["file"], file)
        self.assertEqual(self.request("POST", "/api/trash/missing.json/restore")[0], 404)
        trash = self.data / ".trash"
        (trash / "same.json").write_text(json.dumps(self.sample("待删除")))
        (self.data / "same.json").write_text(json.dumps(self.sample("主列表保留")))
        (trash / "broken.json").write_text("{")
        (trash / "folder.json").mkdir()
        (trash / "linked.json").symlink_to(self.data / "same.json")
        self.assertEqual(self.request("POST", "/api/trash/purge", b'{"files":["same.json"]}', raw=True)[0], 415)
        self.assertEqual(self.request("POST", "/api/trash/purge", {"files": ["same.json", "../same.json"]})[0], 400)
        self.assertEqual(self.request("POST", "/api/trash/purge",
                                      {"files": ["same.json", "broken.json", "folder.json", "linked.json", "same.json"]}),
                         (200, {"removed": ["same.json", "broken.json"], "failed": ["folder.json", "linked.json"]}))
        self.assertTrue((self.data / "same.json").is_file())
        self.assertEqual(self.request("POST", "/api/trash/purge", {"files": ["same.json"]}),
                         (200, {"removed": ["same.json"], "failed": []}))
        self.assertTrue(self.request("GET", "/api/maps")[1]["initialized"])

    def test_concurrent_creates(self):
        threads = []
        results = []
        for index in range(12):
            threads.append(threading.Thread(target=lambda index=index: results.append(self.create(str(index)))))
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(len(set(results)), 12)
        self.assertEqual(len(self.request("GET", "/api/maps")[1]["maps"]), 12)


if __name__ == "__main__":
    unittest.main()
