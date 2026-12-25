"""The editor: cuts next to a recording, who may open the page, one clock for an export."""
import json
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path

from data_studio.server import StudioServer
from data_studio.studio import project
from data_studio.studio.api import Editor
from data_studio.studio.bag import Srf
from data_studio.studio.export import Exporter, Track, align, options
from data_studio.studio.login import PinLogin, own_page, this_pc
from data_studio.studio.pictures import Pictures


class FakeSrf:
    """Two seconds of a 4x2 camera at 10 Hz and one joint."""
    asked: list

    def __init__(self):
        self.asked = []

    def info(self, path):
        return {"seconds": 2.0, "topics": {"camera": "sensor_msgs/Image", "joint_states": "sensor_msgs/JointState"}}

    def read(self, path, topics, start=0.0, end=0.0, every=0.0):
        self.asked.append((tuple(topics), start, end, every))
        for k in range(20):
            time = k / 10
            if time < start or (end and time > end):
                continue
            if "joint_states" in topics:
                yield {"topic": "joint_states", "type": "sensor_msgs/JointState", "time": time, "data": {"name": ["joint1"], "position": [time]}}, b""
            if not every or k % 10 == 0:
                yield {"topic": "camera", "type": "sensor_msgs/Image", "time": time, "data": {"width": 4, "height": 2, "step": 12, "encoding": "rgb8"}}, bytes(24)


def episode(start, end, **more):
    return {"start": start, "end": end, "result": "success", "reviewed": True, "task": "pick", "cut_by": "person", **more}


class Folder(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / "bags"
        self.root.mkdir()
        self.bag = self.root / "a.mcap"
        self.bag.write_bytes(b"never read, never written")


class ProjectTest(Folder):
    def test_cuts_are_saved_next_to_the_recording_and_never_over_somebody_else(self):
        first = project.write(self.bag, [episode(3, 4), episode(1, 2)], "")
        self.assertEqual([e["start"] for e in project.read(self.bag)[0]], [1, 3])
        with self.assertRaises(project.Changed):
            project.write(self.bag, [], "")
        project.write(self.bag, [], first)
        self.assertEqual(project.read(self.bag)[0], [])
        self.assertEqual(self.bag.read_bytes(), b"never read, never written")
        for wrong in ([episode(2, 1)], [episode(1, 3), episode(2, 4)], [episode(1, float("nan"))], [episode(1, 2, result="good")]):
            with self.assertRaises(ValueError):
                project.clean(wrong)

    def test_only_recordings_in_the_folder(self):
        (self.root.parent / "outside.mcap").write_bytes(b"")
        (self.root / "link.mcap").symlink_to(self.root.parent / "outside.mcap")
        self.assertEqual(project.resolve(self.root, "a.mcap"), self.bag.resolve())
        for name in ("../outside.mcap", "link.mcap", str(self.root.parent / "outside.mcap"), "a.studio/episodes.jsonl", "none.mcap"):
            with self.assertRaises(ValueError, msg=name):
                project.resolve(self.root, name)


INFO = """file:      a.mcap
duration:  45.01 s
messages:  28720

topic                        type                                 count        Hz       size  gaps (>3x median)
tf_static                    tf2_msgs/TFMessage                       2         -     2.2 KB  -
camera/color/image_raw       sensor_msgs/Image                      596      13.5    10.9 MB  2 (max 0.11s)
"""


class SrfTest(Folder):
    def test_topics_of_what_srf_bag_info_prints(self):
        srf = self.root / "srf"
        for text, topics in ((INFO, {"tf_static": "tf2_msgs/TFMessage", "camera/color/image_raw": "sensor_msgs/Image"}), ("duration:  1 s\n", None)):
            srf.write_text(f"#!/bin/sh\ncat <<'END'\n{text}END\n")
            srf.chmod(0o755)
            if topics:
                self.assertEqual(Srf(str(srf)).info(self.bag), {"seconds": 45.01, "topics": topics})
            else:  # never "all of them"
                self.assertRaisesRegex(ValueError, "no topics", Srf(str(srf)).info, self.bag)


class PicturesTest(Folder):
    def test_only_the_asked_seconds_are_unpacked_and_only_our_own_copies_are_thrown_away(self):
        srf, scratch = FakeSrf(), self.root.parent / "scratch"
        other = scratch / "mine" / "holiday"
        other.mkdir(parents=True)
        (other / "keep.mcap").write_bytes(bytes(1000))
        pictures = Pictures(scratch, srf, limit=0, keep_free=0)
        overview = pictures.overview(self.bag)
        self.assertEqual((overview["cameras"], overview["strip"]["camera"], len(overview["lines"][0]["t"])), (["camera"], [0.0, 1.0], 20))
        self.assertEqual(len(pictures.block(self.bag, 0)["camera"]), 20)
        self.assertEqual(srf.asked[1][0:2], (("camera",), 0.0))
        self.assertEqual(pictures.picture(self.bag, 0, 0, 3)[:2], b"\xff\xd8")
        self.assertTrue((other / "keep.mcap").exists())
        with self.assertRaisesRegex(ValueError, "20 GB"):
            Pictures(scratch / "b", srf, keep_free=10**18).overview(self.bag)


class LoginTest(unittest.TestCase):
    def test_wrong_pins_wait_longer_and_longer(self):
        now = [0.0]
        login = PinLogin(clock=lambda: now[0])
        wrong = "000000" if login.pin != "000000" else "111111"
        for _ in range(4):
            self.assertEqual(login.login("10.0.0.2", wrong), ("", 0, True))
        self.assertEqual(login.login("10.0.0.2", wrong), ("", 1, True))
        self.assertEqual(login.login("10.0.0.2", login.pin), ("", 1, False), "not even looked at")
        self.assertTrue(login.login("10.0.0.3", login.pin)[0], "somebody else does not wait")
        now[0] = 1.0
        session = login.login("10.0.0.2", login.pin)[0]
        self.assertTrue(login.has(session))
        self.assertFalse(login.has("") or login.has(session[:-1] + "x"))

    def test_strangers_pages_and_proxies(self):
        self.assertTrue(own_page({"Host": "127.0.0.1:7861", "Origin": "http://127.0.0.1:7861"}))
        self.assertFalse(own_page({"Host": "evil.example:7861"}))
        self.assertFalse(own_page({"Host": "127.0.0.1:7861", "Origin": "http://evil.example"}))
        self.assertTrue(this_pc("127.0.0.1", {"Host": "localhost:7861"}))
        self.assertFalse(this_pc("127.0.0.1", {"Host": "localhost:7861", "X-Forwarded-For": "1.2.3.4"}))
        self.assertFalse(this_pc("192.168.0.5", {"Host": "localhost:7861"}))


class ServerTest(Folder):
    def setUp(self):
        super().setUp()
        self.editor = Editor(self.root, Pictures(self.root.parent / "scratch", FakeSrf(), keep_free=0), Exporter(self.root.parent / "datasets", "srf", ""))
        self.server = StudioServer(("127.0.0.1", 0), editor=self.editor)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def ask(self, method, path, body=None, **headers):
        connection = HTTPConnection(*self.server.server_address)
        headers = {name.replace("_", "-"): value for name, value in headers.items()}
        connection.request(method, path, None if body is None else json.dumps(body), {"Content-Type": "application/json", **headers})
        answer = connection.getresponse()
        data = answer.read()
        connection.close()
        return answer, data

    def test_edit_on_this_pc(self):
        self.assertEqual(json.loads(self.ask("GET", "/api/recordings")[1])["recordings"][0]["seconds"], 2.0)
        opened = json.loads(self.ask("GET", "/api/recording?name=a.mcap")[1])
        self.assertEqual((opened["episodes"], opened["revision"], opened["end"]), ([], "", 1.9))
        body = {"name": "a.mcap", "episodes": [episode(0, 1)], "revision": ""}
        self.assertEqual(self.ask("POST", "/api/episodes", body)[0].status, 200)
        self.assertEqual(self.ask("POST", "/api/episodes", body)[0].status, 409)
        self.assertEqual(self.ask("GET", "/api/recording?name=../a.mcap")[0].status, 400)
        self.assertEqual(self.ask("GET", "/api/block?name=a.mcap&block=0")[0].status, 200)
        asked = len(self.editor.pictures.srf.asked)
        for number in (-1, 1, 10**9):  # the recording is 1.9 s long
            self.assertEqual(self.ask("GET", f"/api/block?name=a.mcap&block={number}")[0].status, 400, number)
        self.assertEqual(len(self.editor.pictures.srf.asked), asked, "srf is not even asked")
        self.assertEqual(json.loads(self.ask("GET", "/api/pages")[1]), {"pages": ["editor"]})
        self.assertEqual(self.ask("GET", "/api/sessions")[0].status, 404, "no folder of sessions was given")
        self.assertIn(b"data-home", self.ask("GET", "/")[1])
        self.assertEqual(self.ask("GET", "/../pyproject.toml")[0].status, 404)
        page = self.ask("GET", "/editor")[0]
        self.assertNotIn("unsafe-eval", page.headers["Content-Security-Policy"])
        self.assertIn("script-src 'self';", page.headers["Content-Security-Policy"])

    def test_somebody_else_needs_the_pin_for_every_address(self):
        away = {"X_Forwarded_For": "192.168.0.9"}
        for method, path in (("GET", "/app.js"), ("GET", "/api/recordings"), ("GET", "/api/recording?name=a.mcap"), ("GET", "/api/small?name=a.mcap&camera=0&index=0"),
                             ("GET", "/api/block?name=a.mcap&block=0"), ("GET", "/api/episodes/export"), ("POST", "/api/episodes"), ("POST", "/api/episodes/export")):
            self.assertEqual(self.ask(method, path, {} if method == "POST" else None, **away)[0].status, 401, path)
        for path in ("/", "/labeler", "/editor"):
            page, text = self.ask("GET", path, **away)
            self.assertIn(b'id="pin"', text, path)
        self.assertRegex(page.headers["Content-Security-Policy"], "script-src 'self' 'sha256-")
        self.assertNotIn(self.server.login.pin.encode(), text)
        answer = self.ask("POST", "/login", X_Srf_Pin=self.server.login.pin, **away)[0]
        cookie = answer.headers["Set-Cookie"]
        self.assertIn("HttpOnly", cookie)
        self.assertEqual(self.ask("GET", "/api/recordings", Cookie=cookie.split(";")[0], **away)[0].status, 200)
        self.assertEqual(self.ask("GET", "/api/recordings", Origin="http://evil.example")[0].status, 403)


def track(*pairs):
    values = Track()
    for time, value in pairs:
        values.add(time, value)
    return values


class ExportTest(Folder):
    def test_a_tick_sees_only_the_past_and_acts_with_the_last_command_before_the_next(self):
        joints = track((0.0, [0]), (0.1, [1]), (0.15, [1.5]), (0.2, [2]))
        commands = track((0.05, [10]), (0.19, [19]), (0.2, [20]))
        velocities = track((0.0, [0.3, 0.0]))
        cameras = {"c": track((0.0, "a"), (0.12, "b"))}
        ticks, odd = align(0.0, 0.3, 10, joints, commands, velocities, cameras)
        self.assertEqual([t["state"] for t in ticks], [[0], [1], [2]])
        self.assertEqual([t["action"] for t in ticks], [[10, 0.3, 0.0], [19, 0.3, 0.0], [20, 0.3, 0.0]])
        self.assertEqual([t["images"]["c"] for t in ticks], [0, 0, 1])
        self.assertEqual(odd, [])
        late = align(0.8, 1.0, 10, joints, commands, velocities, cameras)
        self.assertEqual(late[0][0]["action"], [20, 0.0, 0.0], "a velocity does not hold")
        self.assertIn("older", late[1][0])

    def test_what_may_go_in(self):
        with self.assertRaisesRegex(ValueError, "ground truth"):
            options({"cameras": ["camera"], "state": "/truth/joint_states"})
        with self.assertRaisesRegex(ValueError, "unknown option"):
            options({"cameras": ["camera"], "topics": ["x"]})
        exporter = Exporter(self.root.parent / "datasets", "srf", "python")
        project.write(self.bag, [episode(0, 1), episode(1, 2, reviewed=False), episode(2, 3, result="failure"), episode(3, 4, result=None)], "")
        self.assertEqual([e["start"] for e in exporter.plan(self.root, [self.bag], {"cameras": ["camera"]})["episodes"]], [0])
        self.assertEqual(len(exporter.plan(self.root, [self.bag], {"cameras": ["camera"], "failures": True, "unseen": True})["episodes"]), 3)
        (exporter.datasets / "v1").mkdir()
        self.assertEqual(exporter.next_name(), "v2")
        for name in ("v1", "../v2", ".v2"):
            with self.assertRaises(ValueError, msg=name):
                exporter.plan(self.root, [self.bag], {"cameras": ["camera"], "name": name})


if __name__ == "__main__":
    unittest.main()
