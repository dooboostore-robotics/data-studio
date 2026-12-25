"""Who may open the page: the same rules as the web page of srf-viz (src/web/web_auth.cpp).

This PC needs nothing. Everyone else types the 6-digit PIN shown on the terminal that started the server. The PIN is new
at every start and lives in memory only."""
from __future__ import annotations

import hmac
import ipaddress
import secrets
import socket
import threading
import time

PROXIED = ("Forwarded", "Via", "X-Forwarded-For", "X-Forwarded-Host", "X-Real-IP")


def _host(headers) -> str:
    host = (headers.get("Host") or "").lower()
    return host[: host.find("]") + 1] if host.startswith("[") else host.split(":")[0]


def own_page(headers) -> bool:
    """Host is an address or this PC's name (a stranger's domain pointed at us is not), and Origin is this very page."""
    name, pc = _host(headers), socket.gethostname().lower()
    try:
        ipaddress.ip_address(name.strip("[]"))
    except ValueError:
        if name not in ("localhost", pc, pc + ".local"):
            return False
    origin = (headers.get("Origin") or "").lower()
    return not origin or origin in (f"http://{headers['Host'].lower()}", f"https://{headers['Host'].lower()}")


def this_pc(peer: str, headers) -> bool:
    return (peer.startswith("127.") or peer == "::1") and not any(headers.get(name) for name in PROXIED) \
        and _host(headers) in ("localhost", "127.0.0.1", "[::1]")


class PinLogin:
    def __init__(self, clock=time.monotonic):
        self.pin = f"{secrets.randbelow(10**6):06d}"
        self.clock, self.lock = clock, threading.Lock()
        self.sessions: list[str] = []
        self.failures: dict[str, tuple[int, float]] = {}  # "" = everyone together

    def _wait(self, who: str, free: int, longest: int) -> int:
        count, last = self.failures.get(who, (0, 0.0))
        if count < free:
            return 0
        left = last + min(longest, 1 << min(count - free, 10)) - self.clock()
        return max(0, int(-(-left // 1)))

    def wait(self, peer: str) -> int:
        # everyone together: once a minute at the longest, so a day of guessing finds the PIN with 0.15 %
        return max(self._wait("", 20, 60), self._wait(peer, 5, 300))

    def login(self, peer: str, pin: str) -> tuple[str, int, bool]:
        """(session or "", seconds to wait, was the PIN looked at)."""
        with self.lock:
            if (wait := self.wait(peer)) > 0:
                return "", wait, False
            if not hmac.compare_digest(pin.encode(), self.pin.encode()):
                now = self.clock()
                for who in (peer, ""):
                    count, last = self.failures.get(who, (0, now))
                    self.failures[who] = (1 if now - last > 3600 else count + 1, now)
                return "", self.wait(peer), True
            self.failures.pop(peer, None)
            self.sessions.append(secrets.token_hex(16))
            return self.sessions[-1], 0, True

    def has(self, session: str) -> bool:
        return any(hmac.compare_digest(session.encode(), known.encode()) for known in self.sessions)


def show_pin(pin: str) -> bool:
    """On the terminal itself, so it does not end up in a log file."""
    try:
        with open("/dev/tty", "w") as terminal:
            terminal.write(f"[data-studio] PIN {pin}\n")
        return True
    except OSError:
        return False
