"""The built pages (``artifacts/web/dist``), as both servers send them."""
from __future__ import annotations

import base64
import hashlib
import mimetypes
import re
from importlib import resources
from pathlib import Path

# Names and texts come from recordings and folders: whatever slips through as HTML must not run. Styles are inline in the web components.
POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"

CHECKOUT = Path(__file__).resolve().parents[2] / "artifacts" / "web" / "dist"


def page(name: str) -> tuple[bytes, str, list[tuple[str, str]]]:
    """A file of the pages: (bytes, content type, headers)."""
    folder = CHECKOUT if CHECKOUT.is_dir() else resources.files("data_studio.web")  # installed: pyproject.toml puts dist there
    data = folder.joinpath(name).read_bytes()
    inline = "".join(f" 'sha256-{base64.b64encode(hashlib.sha256(script).digest()).decode()}'" for script in re.findall(rb"<script>(.*?)</script>", data, re.S)) if name.endswith(".html") else ""
    return (data, (mimetypes.guess_type(name)[0] or "application/octet-stream") + "; charset=utf-8",
            [("Content-Security-Policy", POLICY.replace("script-src 'self'", "script-src 'self'" + inline))])
