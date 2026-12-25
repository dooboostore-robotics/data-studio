"""HTTP drafter against a fake detection server, and the labeler server end to end."""
import io
import json
import sys
import tempfile
import threading
import types
import unittest
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from PIL import Image

from data_studio.drafters.http import HttpDrafter
from data_studio.labeling.api import Config, Drafters, Labeler
from data_studio.labeling.labels import StaticBox
from data_studio.server import StudioServer

CLASSES = ["can/cola", "bottle", "obstacle/gripper"]


class FakeDetectServer(BaseHTTPRequestHandler):
    """Speaks the detection-server protocol: GET /health, POST /detect/<model> (multipart info + image)."""
    requests: list = []

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200, {"ok": True, "models": ["v1", "v2"], "loaded": []})

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        content_type = self.headers["Content-Type"]
        message = BytesParser(policy=default).parsebytes(b"Content-Type: " + content_type.encode() + b"\r\n\r\n" + body)
        parts = {p.get_param("name", header="content-disposition"): p.get_payload(decode=True) for p in message.iter_parts()}
        info = json.loads(parts["info"])
        image = Image.open(io.BytesIO(parts["image"]))
        FakeDetectServer.requests.append({"path": self.path, "info": info, "size": image.size})
        if self.path != "/detect/v2":
            self.reply(400, {"ok": False, "error": "unknown model"})
            return
        self.reply(200, {"ok": True, "model": "v2", "tags": [], "objects": [
            {"category": "can", "label": "cola", "bbox": [0, 0, 500, 500], "score": 0.9,
             "polygon": [[0, 0], [40, 0], [40, 40]]},
            {"category": "bottle", "label": "bottle", "bbox": [500, 0, 1000, 250]},  # full name as label, no score
            {"category": "can", "label": "cola", "bbox": [500, 500, 1000, 1000], "score": 0.1},  # below conf
            {"category": "person", "label": "adult", "bbox": [0, 0, 100, 100]},  # not a class
        ]})

    def log_message(self, *args):
        pass


def start(server) -> str:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_address[1]}"


def call(url, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = Request(url, data=data, headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=10) as response:
        return json.loads(response.read())


class WithDetectServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.detect = ThreadingHTTPServer(("127.0.0.1", 0), FakeDetectServer)
        cls.detect_url = start(cls.detect)

    @classmethod
    def tearDownClass(cls):
        cls.detect.shutdown()
        cls.detect.server_close()


class HttpDrafterTest(WithDetectServer):
    def test_request_and_reply(self):
        FakeDetectServer.requests.clear()
        drafter = HttpDrafter(self.detect_url)
        self.assertEqual(drafter.health()["models"], ["v1", "v2"])
        objects, device = drafter.detect(Image.new("RGB", (80, 40)), "", 0.3, CLASSES, {})  # no model → last one
        self.assertEqual(FakeDetectServer.requests[-1],
                         {"path": "/detect/v2", "info": {"encoding": "png", "width": 80, "height": 40}, "size": (80, 40)})
        self.assertEqual(device, f"v2 @ {self.detect_url}")
        self.assertEqual([(o["variant"], o["bbox"]) for o in objects],
                         [("can/cola", [0.0, 0.0, 40.0, 20.0]), ("bottle", [40.0, 0.0, 80.0, 10.0])])
        self.assertEqual(objects[0]["score"], 0.9)
        self.assertEqual(objects[0]["polygon"], [[0.0, 0.0], [40.0, 0.0], [40.0, 40.0]])
        self.assertNotIn("score", objects[1])

    def test_errors(self):
        with self.assertRaises(RuntimeError) as caught:
            HttpDrafter(self.detect_url).detect(Image.new("RGB", (8, 8)), "v1", 0.3, CLASSES, {})
        self.assertIn("unknown model", str(caught.exception))
        self.assertTrue(HttpDrafter("http://127.0.0.1:9").health()["error"])  # down → reported, not raised
        with self.assertRaises(RuntimeError):
            HttpDrafter("").detect(Image.new("RGB", (8, 8)), "", 0.3, CLASSES, {})


class LabelerServerTest(WithDetectServer):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp()).resolve()
        self.root = self.tmp / "sessions"
        image = self.root / "s1" / "01_a" / "rs_color" / "0001.jpg"
        image.parent.mkdir(parents=True)
        Image.new("RGB", (100, 50)).save(image)
        config = Config(root=self.root, classes=CLASSES, datasets=self.tmp / "datasets",
                        static_boxes=[StaticBox.parse("obstacle/gripper:0.5,0.5,1,1@/rs_color/")],
                        train_command="train --data {data}")
        self.server = StudioServer(("127.0.0.1", 0), Labeler(config, Drafters(detect_url=self.detect_url)))
        self.url = start(self.server)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def test_label_flow(self):
        health = call(f"{self.url}/api/health")
        self.assertEqual(health["backends"]["http"]["models"], ["v1", "v2"])
        self.assertEqual(health["static_boxes"][0]["label"], "obstacle/gripper")
        with urlopen(f"{self.url}/labeler", timeout=10) as response:
            self.assertIn(b"data-studio", response.read())
        sessions = call(f"{self.url}/api/sessions")["sessions"]
        self.assertEqual([(s["name"], s["images"]) for s in sessions], [("s1", 1)])
        session = call(f"{self.url}/api/session?path=s1")
        self.assertEqual(session["cameras"], ["rs_color"])
        key = session["images"][0]["key"]

        drafted = call(f"{self.url}/api/autolabel", {"session": "s1", "image": key, "backend": "http",
                                                     "http_model": "v2", "conf": 0.3})
        self.assertEqual([o["variant"] for o in drafted["objects"]], ["can/cola", "bottle", "obstacle/gripper"])

        saved = call(f"{self.url}/api/label", {"session": "s1", "image": key, "objects": drafted["objects"], "reviewed": True})
        self.assertEqual((saved["count"], saved["label"]["source"]), (3, "labeler"))
        stored = [json.loads(line) for line in (self.root / "s1" / "labels.jsonl").read_text().splitlines()]
        self.assertEqual(stored[0]["image"], key)

        info = call(f"{self.url}/api/export-info")
        self.assertEqual((info["next"], info["sessions"][0]["done"]), ("v1", 1))
        exported = call(f"{self.url}/api/export", {"sessions": ["s1"], "name": "v1"})
        self.assertEqual(exported["counts"], {"train": 1, "val": 0, "test": 0})
        self.assertEqual(exported["command"], f"train --data {self.tmp / 'datasets' / 'v1'}")

    def status(self, path, body=None, **headers):
        headers = {name.replace("_", "-"): value for name, value in headers.items()}
        try:
            with urlopen(Request(self.url + path, None if body is None else json.dumps(body).encode(), headers), timeout=10) as response:
                return response.status
        except HTTPError as error:
            return error.code

    def test_only_what_is_below_the_root(self):
        outside, inside = self.tmp / "private", self.root / "more"
        for folder in (outside, inside / "s2"):
            folder.mkdir(parents=True)
            Image.new("RGB", (8, 8)).save(folder / "1.jpg")
        (self.root / "link").symlink_to(outside)
        self.assertEqual(self.status(f"/api/image?root={inside}&session=s2&path=1.jpg"), 200)
        for query in ("session=s1&path=../../etc/passwd", f"session={outside}&path=1.jpg", "session=../private&path=1.jpg", "session=link&path=1.jpg",
                      f"root={self.tmp}&session=private&path=1.jpg", f"root={outside}&session=.&path=1.jpg"):
            self.assertEqual(self.status(f"/api/image?{query}"), 400, query)
        for root in (self.tmp, "/"):
            self.assertEqual(self.status(f"/api/sessions?root={root}"), 400)

    def test_yolo_opens_only_files_beside_its_model(self):
        models, opened = self.tmp / "models", []
        models.mkdir()
        for file in (models / "a.pt", models / "b.pt", self.tmp / "evil.pt", self.root / "evil.pt"):
            file.touch()
        (models / "link.pt").symlink_to(self.tmp / "evil.pt")
        self.server.parts["labeler"].drafters.yolo.default_model = str(models / "a.pt")

        class Model:
            def __init__(self, path):
                opened.append(path)

            def predict(self, **_):
                return []

        def status(name):
            return self.status("/api/autolabel", {"session": "s1", "image": "01_a/rs_color/0001.jpg", "backend": "yolo", "yolo_model": name},
                               Content_Type="application/json")

        with mock.patch.dict(sys.modules, {"ultralytics": types.SimpleNamespace(YOLO=Model)}):
            for name in (self.tmp / "evil.pt", "../evil.pt", self.root / "evil.pt", "link.pt", "missing.pt", "https://example.com/x.pt"):
                self.assertEqual(status(str(name)), 400, name)
            self.assertEqual(opened, [])
            self.assertEqual([status(""), status("b.pt")], [200, 200])
        self.assertEqual(opened, [str(models / "a.pt"), str(models / "b.pt")])

    def test_strangers_pages_are_refused(self):
        body = {"session": "s1", "image": "01_a/rs_color/0001.jpg", "objects": []}
        json_type = {"Content_Type": "application/json"}
        self.assertEqual(self.status("/api/sessions", Host="evil.example"), 403)
        self.assertEqual(self.status("/api/label", body, Origin="http://evil.example", **json_type), 403)
        self.assertGreaterEqual(self.status("/api/label", body, Content_Type="text/plain"), 400)
        self.assertFalse((self.root / "s1" / "labels.jsonl").exists())
        self.assertEqual(self.status("/api/label", body, Origin=self.url, **json_type), 200)


if __name__ == "__main__":
    unittest.main()
