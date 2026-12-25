#!/usr/bin/env python3
"""What the app's tests talk to: the web app over https, a HackRF with NetRF, and a Raspberry Pi with a radio.

usage: stand_ins.py <web folder> <certificate folder>   (run.sh starts it; all of it is on this Mac's own 127.0.0.1)
"""
import asyncio
import http.server
import os
import socket
import ssl
import struct
import subprocess
import sys
import threading
import time
from argparse import Namespace
from functools import partial
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'pi'))
import mayhem_pi as pi  # noqa: E402

WEB, CERTS = Path(sys.argv[1]), Path(sys.argv[2])
NETRF = PI = '127.0.0.1'
NOISE = bytes(b & 15 for b in os.urandom(1 << 20))


def site():
    class Page(http.server.SimpleHTTPRequestHandler):
        extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.webmanifest': 'application/manifest+json'}

        def log_message(self, *a):
            pass
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 8444), partial(Page, directory=str(WEB)))
    c = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    c.load_cert_chain(CERTS / 'site.pem')
    s.socket = c.wrap_socket(s.socket, server_side=True, do_handshake_on_connect=False)
    s.serve_forever()


class NetRf:
    """The firmware's side of web/src/netrf.ts, after netrf_net.c."""

    def __init__(self):
        self.s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.s.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 1 << 20)
        self.s.bind((NETRF, 7700))
        self.freq, self.rate, self.to, self.size, self.made = 98_100_000, 2_000_000, None, 1400, {}

    def serve(self):
        threading.Thread(target=self.stream, daemon=True).start()
        while True:
            d, who = self.s.recvfrom(2048)
            if d[:3] != b'NR\x01' or len(d) < 4:
                continue
            c, body, r = d[3:4], d[4:], b'\x01'
            if c == b'H':
                r = b'NetRF stand-in'
            elif c == b'F':
                self.freq = struct.unpack('>Q', body)[0]
            elif c == b'R':
                n, by = struct.unpack('>II', body)
                self.rate = n // by
            elif c == b'M':
                mode, port, self.size = struct.unpack('>BHH', body)
                self.to, r = ((who[0], port) if mode else None), body[:1]
                print('netrf: mode', mode, self.freq, self.rate, flush=True)
            elif c not in (b'W', b'L', b'V', b'A', b'B'):
                continue
            self.s.sendto(b'NR\x01' + bytes([c[0] | 0x80]) + r, who)

    def samples(self):
        if self.rate >= 10_000_000:     # the page measuring the link: only that they arrive counts, and stations take too long to make
            return NOISE
        k = self.freq // 100_000, self.rate
        if k not in self.made:
            f = pi.FakeDongle()
            f.v = {'set_sample_rate': self.rate, 'set_center_freq': self.freq}
            b = f.make(0)
            self.made[k] = b.translate(bytes(x ^ 0x80 for x in range(256)))
        return self.made[k]

    def stream(self):
        seq = at = sent = 0
        now, began = None, 0.0
        while True:
            to, k = self.to, (self.to, self.rate)
            if not to:
                now = None
                time.sleep(0.01)
                continue
            b = self.samples()
            if k != now:
                if now is None:
                    seq = 0
                now, began, sent = k, time.monotonic(), 0
            size = self.size
            due = int((time.monotonic() - began) * self.rate * 2) - sent
            if due > self.rate:             # far behind: this Mac is busy, so start the clock again
                now = (None, 0)
                continue
            for _ in range(max(0, due // size)):
                at %= len(b)
                p = b[at:at + size]
                if len(p) < size:
                    p += b[:size - len(p)]
                at += size
                sent += size
                try:
                    self.s.sendto(b'NRD1' + struct.pack('>II', seq & 0xffffffff, 0) + p, to)
                except OSError:
                    pass
                seq += 1
            time.sleep(0.001)


async def raspberry():
    pi.addresses = lambda: [PI]
    pi.PRIVATE += ('127.0.0.0/8',)      # what its certificate may be for
    await pi.main(Namespace(site=str(WEB), state=str(CERTS / 'pi'), port=8443, http_port=8081, bind=PI, host='mayhem', fake=True))


if __name__ == '__main__':
    for f in (site, NetRf().serve):
        threading.Thread(target=f, daemon=True).start()
    asyncio.run(raspberry())
