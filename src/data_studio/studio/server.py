"""The editor: cut recordings into episodes, say which ones worked, export them.

    data-studio edit --root <recordings>        → http://127.0.0.1:7861/

The recordings are never written. Cuts go to ``<recording>.studio/episodes.jsonl``."""
from __future__ import annotations

import base64
import hashlib
import json
import mimetypes
import re
import threading
import traceback
from dataclasses import dataclass
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import resources
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from data_studio.studio import project
from data_studio.studio.export import Exporter
from data_studio.studio.login import PinLogin, own_page, show_pin, this_pc
from data_studio.studio.pictures import BLOCK, Pictures

# Names and texts come from recordings: whatever slips through as HTML must not run. Styles are inline in the web components.
POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
FILES = {"/": "index.html", "/studio.js": "studio.js", "/studio.css": "studio.css"}


@dataclass
class Config:
    root: Path
    pictures: Pictures
    exporter: Exporter


class StudioServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, config: Config):
        super().__init__(address, Handler)
        self.config = config
        self.login = PinLogin()
        self.save_lock = threading.Lock()
        self.seconds: dict[tuple, float] = {}  # lengths for the list, by (path, size, time)

    @property
    def cookie(self) -> str:
        return f"data_studio_{self.server_address[1]}"


class Handler(BaseHTTPRequestHandler):
    server: StudioServer

    def log_message(self, fmt, *args):
        pass

    def reply(self, data: bytes, kind: str, status=200, headers=()):
        self.send_response(status)
        for name, value in (("Content-Type", kind), ("Content-Length", str(len(data))), ("Cache-Control", "no-store"),
                            ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "SAMEORIGIN"), *headers):
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def json(self, payload, status=200, headers=()):
        self.reply(json.dumps(payload, ensure_ascii=False).encode(), "application/json; charset=utf-8", status, headers)

    def file(self, name: str):
        data = resources.files("data_studio.web").joinpath("studio", name).read_bytes()
        inline = "".join(f" 'sha256-{base64.b64encode(hashlib.sha256(script).digest()).decode()}'" for script in re.findall(rb"<script>(.*?)</script>", data, re.S)) if name.endswith(".html") else ""
        self.reply(data, (mimetypes.guess_type(name)[0] or "application/octet-stream") + "; charset=utf-8",
                   headers=[("Content-Security-Policy", POLICY.replace("script-src 'self'", "script-src 'self'" + inline))])

    def admitted(self) -> bool:
        """In front of every address. False = already answered."""
        if not own_page(self.headers):
            self.json({"error": "wrong address"}, 403)
            return False
        if this_pc(self.client_address[0], self.headers):
            return True
        session = SimpleCookie(self.headers.get("Cookie", "")).get(self.server.cookie)
        if session is not None and self.server.login.has(session.value):
            return True
        if self.command == "GET" and urlparse(self.path).path == "/":
            self.file("pin.html")
        elif self.command == "POST" and self.path == "/login":
            session, wait, checked = self.server.login.login(self.client_address[0], self.headers.get("X-Srf-Pin", ""))
            if session:
                self.json({}, headers=[("Set-Cookie", f"{self.server.cookie}={session}; HttpOnly; SameSite=Strict; Path=/")])
            else:
                self.json({"error": "wrong PIN"}, 403 if checked else 429, [("Retry-After", str(wait))])
        else:
            self.json({"error": "log in first"}, 401)
        return False

    def do_GET(self):
        config = self.server.config
        url = urlparse(self.path)
        query = {name: values[0] for name, values in parse_qs(url.query).items()}
        try:
            if not self.admitted():
                return
            recording = project.resolve(config.root, query["name"]) if "name" in query else None
            if url.path in FILES:
                self.file(FILES[url.path])
            elif url.path == "/api/recordings":
                self.json({"recordings": [self.summary(name) for name in project.recordings(config.root)]})
            elif url.path == "/api/recording" and recording:
                episodes, revision = project.read(recording)
                self.json({**config.pictures.overview(recording), "episodes": episodes, "revision": revision, "block": BLOCK})
            elif url.path == "/api/small" and recording:
                self.reply(config.pictures.small(recording, int(query["camera"]), int(query["index"])), "image/jpeg")
            elif url.path == "/api/block" and recording:
                self.json(config.pictures.block(recording, int(query["block"])))
            elif url.path == "/api/picture" and recording:
                self.reply(config.pictures.picture(recording, int(query["block"]), int(query["camera"]), int(query["index"])), "image/jpeg")
            elif url.path == "/api/export":
                self.json(config.exporter.status())
            else:
                self.json({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            self.failed(error)

    def do_POST(self):
        config = self.server.config
        path = urlparse(self.path).path
        try:
            if not self.admitted():
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length > 10_000_000 or not self.headers.get("Content-Type", "").startswith("application/json"):
                raise ValueError("a JSON body is needed")
            body = json.loads(self.rfile.read(length))
            if path == "/api/episodes":
                recording = project.resolve(config.root, str(body["name"]))
                with self.server.save_lock:
                    self.json({"revision": project.write(recording, body["episodes"], str(body["revision"]))})
            elif path == "/api/export":
                recordings = [project.resolve(config.root, str(name)) for name in body.pop("recordings")]
                self.json(config.exporter.start(config.root, recordings, body))
            else:
                self.json({"error": "not found"}, 404)
        except project.Changed as error:
            self.json({"error": str(error)}, 409)
        except Exception as error:
            self.failed(error)

    def failed(self, error: Exception):
        if not isinstance(error, (ValueError, KeyError)):
            traceback.print_exc()
        self.json({"error": str(error)}, 400)

    def summary(self, name: str) -> dict:
        path = self.server.config.root / name
        row = {"name": name, "bytes": 0, "seconds": None, "episodes": 0, "reviewed": 0}
        try:
            stat = path.stat()
            key = (name, stat.st_size, stat.st_mtime_ns)
            if key not in self.server.seconds:
                self.server.seconds[key] = self.server.config.pictures.srf.info(path)["seconds"]
            episodes = project.read(path)[0]
            return {**row, "bytes": stat.st_size, "seconds": self.server.seconds[key], "episodes": len(episodes),
                    "reviewed": sum(e.get("reviewed") is True for e in episodes)}
        except (OSError, ValueError) as error:  # one bad file does not hide the others
            return {**row, "error": str(error)}


def serve(host: str, port: int, config: Config) -> None:
    server = StudioServer((host, port), config)
    print(f"[data-studio] editor http://{host}:{server.server_address[1]}/", flush=True)
    print(f"[data-studio] recordings: {config.root}", flush=True)
    if host not in ("127.0.0.1", "localhost", "::1") and not show_pin(server.login.pin):
        print("[data-studio] no terminal to show the PIN on: only this PC can open the page", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
