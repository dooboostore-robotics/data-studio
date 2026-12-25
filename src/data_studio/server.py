"""The one web server: the labeler (``labeling/api.py``) and the editor (``studio/api.py``) are pages of it.

    data-studio serve --sessions <folder> --classes <file> --recordings <folder>      → http://127.0.0.1:7860/

Whoever is not on this PC types a PIN first, for every address."""
from __future__ import annotations

import json
import traceback
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from data_studio.labeling.api import Labeler
from data_studio.page import page
from data_studio.studio.api import Editor
from data_studio.studio.login import PinLogin, own_page, show_pin, this_pc
from data_studio.studio.project import Changed

PAGES = {"/": "index.html", "/labeler": "labeler.html", "/editor": "editor.html"}
FILES = ("app.js", "home.css", "labeler.css", "editor.css", "lang.json")
MOST = 10_000_000  # bytes of a request


class StudioServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, labeler: Labeler | None = None, editor: Editor | None = None):
        super().__init__(address, Handler)
        self.parts = {name: part for name, part in (("labeler", labeler), ("editor", editor)) if part}  # page → what answers it
        self.login = PinLogin()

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
        data, kind, headers = page(name)
        self.reply(data, kind, headers=headers)

    def admitted(self, path: str) -> bool:
        """In front of every address. False = already answered."""
        if not own_page(self.headers):
            self.json({"error": "wrong address"}, 403)
            return False
        if this_pc(self.client_address[0], self.headers):
            return True
        session = SimpleCookie(self.headers.get("Cookie", "")).get(self.server.cookie)
        if session is not None and self.server.login.has(session.value):
            return True
        if self.command == "GET" and path in PAGES:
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
        url = urlparse(self.path)
        path, name = url.path, url.path[1:]
        try:
            if not self.admitted(path):
                return
            if path in PAGES:
                self.file(PAGES[path])
            elif name in FILES:
                self.file(name)
            elif path == "/api/pages":
                self.json({"pages": list(self.server.parts)})
            else:
                self.ask("get", path, {key: values[0] for key, values in parse_qs(url.query).items()})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            self.failed(error)

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            if not self.admitted(path):
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length > MOST or not self.headers.get("Content-Type", "").startswith("application/json"):  # a form of a stranger's page cannot say this
                raise ValueError("a JSON body is needed")
            self.ask("post", path, json.loads(self.rfile.read(length) or b"{}"))
        except Changed as error:
            self.json({"error": str(error)}, 409)
        except Exception as error:
            self.failed(error)

    def ask(self, method: str, path: str, values: dict):
        """The part that knows the address answers: a dict (sent as JSON) or (bytes, content type)."""
        for part in self.server.parts.values():
            answer = getattr(part, method)(path, values)
            if answer is not None:
                return self.reply(*answer) if isinstance(answer, tuple) else self.json(answer)
        self.json({"error": "not found"}, 404)

    def failed(self, error: Exception):
        if not isinstance(error, (ValueError, KeyError)):
            traceback.print_exc()
        self.json({"error": str(error)}, 400)


def serve(host: str, port: int, labeler: Labeler | None, editor: Editor | None) -> None:
    server = StudioServer((host, port), labeler, editor)
    print(f"[data-studio] http://{host}:{server.server_address[1]}/", flush=True)
    for name, part in server.parts.items():
        for line in part.about():
            print(f"[data-studio] {name}: {line}", flush=True)
    if host not in ("127.0.0.1", "localhost", "::1") and not show_pin(server.login.pin):
        print("[data-studio] no terminal to show the PIN on: only this PC can open the pages", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
