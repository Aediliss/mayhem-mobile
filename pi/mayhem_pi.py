#!/usr/bin/env python3
"""Mayhem Mobile on a Raspberry Pi: serves the web app, and the samples of the RTL-SDR attached to the Pi.

A phone or a laptop opens https://<pi>.local/ and gets the app with the Pi's radio already connected. All decoding
runs in the browser; the Pi only moves samples, so a small Pi will do. Receive only: an RTL-SDR has no transmitter.

Python's standard library and librtlsdr (Debian's rtl-sdr package) are all it needs. The other end, and the messages,
are in web/src/piradio.ts.

  https :443   the app (a folder made by update_site.py), /iq the radio, /pi/status.json
  http  :80    how to trust this Pi's certificate, once per phone. Browsers give a page its audio player, location and
               offline copy only over https, and no public authority signs a .local name.

GPL-3.0-or-later, as the rest of Mayhem Mobile.
"""
import argparse
import asyncio
import base64
import ctypes
import ctypes.util
import hashlib
import html
import ipaddress
import json
import math
import mimetypes
import os
import re
import socket
import ssl
import struct
import subprocess
import sys
import threading
import time
from email.utils import formatdate
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

HERE = Path(__file__).resolve().parent
TAKEN, FAILED = 4001, 4002          # close codes, as in piradio.ts
BACKLOG = 1_500_000                 # bytes waiting for the network before samples are left out (0.3 s at 2.4 Msps)
RATES = ((225_001, 300_000), (900_001, 3_200_000))
TUNERS = {1: 'E4000', 2: 'FC0012', 3: 'FC0013', 4: 'FC2580', 5: 'R820T/R820T2', 6: 'R828D'}
SETUP_ERRORS = {-1: 'the dongle did not answer', -3: 'Linux will not let this service use the dongle',
                -4: 'the dongle was unplugged', -6: 'another program on the Pi is using the dongle'}


def log(*a):
    print(*a, flush=True)


class RadioError(Exception):
    pass


# ---- the dongle ------------------------------------------------------------------------------------------------

READ_CB = ctypes.CFUNCTYPE(None, ctypes.POINTER(ctypes.c_ubyte), ctypes.c_uint32, ctypes.c_void_p)


def load_librtlsdr():
    for name in (ctypes.util.find_library('rtlsdr'), 'librtlsdr.so.2', 'librtlsdr.so.0'):
        if not name:
            continue
        try:
            lib = ctypes.CDLL(name)
        except OSError:
            continue
        dev, u32, i32 = ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int
        lib.rtlsdr_open.argtypes = [ctypes.POINTER(dev), u32]
        lib.rtlsdr_get_device_name.argtypes = [u32]
        lib.rtlsdr_get_device_name.restype = ctypes.c_char_p
        lib.rtlsdr_read_async.argtypes = [dev, READ_CB, ctypes.c_void_p, u32, u32]
        for f in ('close', 'reset_buffer', 'cancel_async', 'get_tuner_type'):
            getattr(lib, 'rtlsdr_' + f).argtypes = [dev]
        for f, t in (('set_center_freq', u32), ('set_sample_rate', u32), ('set_freq_correction', i32), ('set_agc_mode', i32),
                     ('set_tuner_gain_mode', i32), ('set_tuner_gain', i32), ('set_direct_sampling', i32), ('set_bias_tee', i32)):
            getattr(lib, 'rtlsdr_' + f).argtypes = [dev, t]
        return lib
    raise RadioError('librtlsdr is not installed (sudo apt install rtl-sdr)')


class RtlDongle:
    """librtlsdr, called directly. Every method blocks for a few milliseconds of USB traffic."""

    def __init__(self):
        self.lib = load_librtlsdr()
        if not self.lib.rtlsdr_get_device_count():
            raise RadioError('no RTL-SDR found on the Pi: check its USB cable (with the hat, one cable only: internal or USB-C, never both)')
        self.dev = ctypes.c_void_p()
        r = self.lib.rtlsdr_open(ctypes.byref(self.dev), 0)
        if r < 0:
            raise RadioError(SETUP_ERRORS.get(r, f'the dongle could not be opened ({r})'))
        self.name = (self.lib.rtlsdr_get_device_name(0) or b'RTL-SDR').decode(errors='replace')
        self.tuner = TUNERS.get(self.lib.rtlsdr_get_tuner_type(self.dev), '')

    def call(self, name, value):
        r = getattr(self.lib, 'rtlsdr_' + name)(self.dev, value)
        if r < 0:
            raise RadioError(f'{name.replace("_", " ")} {value} was refused ({r})')

    def read(self, on_samples, size):
        """Blocks, calling on_samples(bytes) from this thread, until cancel()."""
        cb = READ_CB(lambda buf, n, _ctx: on_samples(ctypes.string_at(buf, n)))
        self.lib.rtlsdr_reset_buffer(self.dev)
        self.lib.rtlsdr_read_async(self.dev, cb, None, 16, size)

    def cancel(self):
        self.lib.rtlsdr_cancel_async(self.dev)

    def close(self):
        self.lib.rtlsdr_close(self.dev)


class FakeDongle:
    """--fake: a radio with no radio. FM stations at 98.1 MHz (a 1 kHz tone) and 433.92 MHz, on noise."""
    name, tuner = 'Simulated radio', 'R820T/R820T2'
    STATIONS = (98_100_000, 433_920_000)

    def __init__(self):
        self.v = {}
        self.stop = threading.Event()
        self.block = None

    def call(self, name, value):
        self.v[name] = value
        if name in ('set_sample_rate', 'set_center_freq'):      # a new gain changes nothing here, and making it takes a while
            self.block = None

    def make(self, size):
        """A tenth of a second, looped: the tone and the carrier both come round whole."""
        import random
        rate, lo, rnd = self.v['set_sample_rate'], self.v['set_center_freq'], random.Random(1)
        n = rate // 10
        offs = [round((f - lo) / 10) * 10 for f in self.STATIONS if abs(f - lo) < rate * 0.45]
        out = bytearray(2 * n)
        noise = [rnd.gauss(0, 3) for _ in range(4099)]
        for i in range(n):
            re_, im = noise[i % 4099], noise[(i * 7 + 13) % 4099]
            for off in offs:
                ph = 2 * math.pi * (off * i / rate) + 40 * math.sin(2 * math.pi * 1000 * i / rate)
                re_ += 40 * math.cos(ph)
                im += 40 * math.sin(ph)
            out[2 * i] = max(0, min(255, round(127.5 + re_)))
            out[2 * i + 1] = max(0, min(255, round(127.5 + im)))
        return bytes(out)

    def read(self, on_samples, size):
        self.stop.clear()
        at, due = 0, time.monotonic()
        while not self.stop.is_set():
            b = self.block or self.make(size)
            self.block = b
            at %= len(b)
            on_samples((b[at:] + b)[:size] if at + size > len(b) else b[at:at + size])
            at += size
            due = max(due + size / 2 / self.v['set_sample_rate'], time.monotonic() - 0.2)
            self.stop.wait(max(0, due - time.monotonic()))

    def cancel(self):
        self.stop.set()

    def close(self):
        pass


def clean(m):
    """A settings message from the page, checked: anything can be on the other end of a socket."""
    def num(k, lo, hi):
        v = m.get(k)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
            raise ValueError(k)
        return int(v)
    rate = num('rate', 225_001, 3_200_000)
    if not any(lo <= rate <= hi for lo, hi in RATES):
        raise ValueError('rate')
    return {'rate': rate, 'freq': num('freq', 0, 2_000_000_000), 'gain': num('gain', -1, 600), 'ppm': num('ppm', -1000, 1000),
            'direct': m.get('direct') is True, 'rtlAgc': m.get('rtlAgc') is True, 'bias': m.get('bias') is True}


class Tuning:
    """The dongle's settings and its reading thread. Methods block; one worker thread runs them, in order."""

    def __init__(self, dongle, on_samples, on_end):
        self.d, self.on_samples, self.on_end = dongle, on_samples, on_end
        self.now = {}
        self.thread = None
        self.stopping = False
        d = dongle
        d.call('set_bias_tee', 0)

    def reader(self, size):
        self.d.read(self.on_samples, size)
        if not self.stopping:
            self.on_end()

    def halt(self):
        self.stopping = True
        while self.thread and self.thread.is_alive():
            self.d.cancel()             # refused until the read has really begun, so asked until it ends
            self.thread.join(0.05)
        self.thread = None

    def apply(self, want):
        """Make it so. Returns (frequency changed, what the dongle refused or None). A refused setting stays as it was
        and the rest still land; whatever happens, the dongle is read again afterwards."""
        d, now, refused = self.d, self.now, []

        def put(names, *calls):
            try:
                for c in calls:
                    d.call(*c)
            except RadioError as e:
                refused.append(e)
                return False
            now.update((k, want[k]) for k in names)
            return True
        new = {k for k in want if now.get(k) != want[k]}
        if 'rate' in new:
            self.halt()                 # so nothing sampled at the old rate can follow the word that it changed
            put(['rate'], ('set_sample_rate', want['rate']))
        if 'ppm' in new:                # librtlsdr refuses the value it already has (0 at open)
            put(['ppm'], *([('set_freq_correction', want['ppm'])] if want['ppm'] or 'ppm' in now else []))
        if 'direct' in new:             # 2: the Q branch, where these boards put HF
            told = want['direct'] or 'direct' in now
            if put(['direct'], *([('set_direct_sampling', 2 if want['direct'] else 0)] if told else [])) and told:
                new |= {'freq', 'gain'}     # leaving it sets the tuner up afresh
        moved = 'freq' in new and put(['freq'], ('set_center_freq', want['freq']))
        if 'gain' in new and not want['direct']:
            put(['gain'], ('set_tuner_gain_mode', 0 if want['gain'] < 0 else 1),
                *([('set_tuner_gain', want['gain'])] if want['gain'] >= 0 else []))
        if 'rtlAgc' in new:
            put(['rtlAgc'], ('set_agc_mode', int(want['rtlAgc'])))
        if 'bias' in new:
            put(['bias'], ('set_bias_tee', int(want['bias'])))
        if self.thread is None:
            self.stopping = False
            # about 30 buffers a second at any rate, in the 16 KiB steps USB likes
            size = max(1, min(8, round(now.get('rate', want['rate']) * 2 / 30 / 16384))) * 16384
            self.thread = threading.Thread(target=self.reader, args=(size,), daemon=True)
            self.thread.start()
        return moved, refused[0] if refused else None

    def close(self):
        self.halt()
        try:
            self.d.call('set_bias_tee', 0)
        except RadioError:
            pass
        self.d.close()


# ---- WebSocket (RFC 6455), as much as this needs ------------------------------------------------------------------

class WebSocket:
    def __init__(self, reader, writer):
        self.r, self.w = reader, writer
        self.closed = False

    def frame(self, op, data):
        if self.closed or self.w.is_closing():
            return
        n = len(data)
        head = bytes([0x80 | op]) + (bytes([n]) if n < 126 else struct.pack('>BH', 126, n) if n < 65536 else struct.pack('>BQ', 127, n))
        self.w.write(head)
        self.w.write(data)

    def json(self, m):
        self.frame(1, json.dumps(m).encode())

    def close(self, code, reason=''):
        self.frame(8, struct.pack('>H', code) + reason.encode()[:120])
        self.closed = True

    async def recv(self):
        """The next text message; None once the other end has closed."""
        text = b''
        while True:
            a, b = await self.r.readexactly(2)
            n = b & 127
            if n == 126:
                n, = struct.unpack('>H', await self.r.readexactly(2))
            elif n == 127:
                n, = struct.unpack('>Q', await self.r.readexactly(8))
            if not b & 128 or n + len(text) > 65536:
                return None
            mask = await self.r.readexactly(4)
            body = bytes(c ^ mask[i & 3] for i, c in enumerate(await self.r.readexactly(n)))
            op = a & 15
            if op == 8:
                return None
            if op == 9:
                self.frame(10, body)
            elif op in (0, 1):
                text += body
                if a & 128:
                    return text.decode(errors='replace')


# ---- one page and the radio ------------------------------------------------------------------------------------

class Station:
    """The radio, and whichever page has it: the last one to ask."""

    def __init__(self, make_dongle, host):
        self.make, self.host = make_dongle, host
        self.ws = None
        self.leave = asyncio.Event()    # set when that page's session must end
        self.page = ''                  # which page that is, by the id it made up
        self.free = asyncio.Lock()
        self.sent = self.left_out = 0
        self.settings = None

    async def serve(self, ws, page='', again=False):
        # a page coming back by itself (a phone waking up) does not take the radio from whoever has it since
        if self.ws and again and page != self.page:
            ws.close(TAKEN, 'another device has the radio')
            return
        if self.ws:
            self.ws.close(TAKEN, 'another device took the radio')
            self.ws.w.close()
            # a phone that is asleep reads nothing, so its socket can take half a minute to finish closing: the session
            # is told to end now, and what is left of the connection is dropped shortly after
            self.leave.set()
            asyncio.get_running_loop().call_later(2, self.ws.w.transport.abort)
        self.ws, self.page = ws, page
        self.leave = leave = asyncio.Event()
        async with self.free:
            if self.ws is not ws:       # a third page came while this one waited
                return
            try:
                await self.session(ws, leave)
            finally:
                self.settings = None
                if self.ws is ws:
                    self.ws = None

    async def session(self, ws, gone):
        loop = asyncio.get_running_loop()
        try:
            dongle = await asyncio.to_thread(self.make)
        except RadioError as e:
            log('radio:', e)
            ws.close(FAILED, str(e))
            return
        missing = 0                     # samples left out since the last buffer sent
        after = []                      # [buffers still to pass, message]: samples in flight when a retune landed

        def samples(b):
            nonlocal missing
            if not ws.w.transport:          # the page has just gone
                return
            if ws.w.transport.get_write_buffer_size() > BACKLOG:
                missing += len(b) // 2
                self.left_out += len(b) // 2
                return
            if missing:
                ws.json({'type': 'gap', 'samples': missing})
                missing = 0
            for x in after[:]:
                x[0] -= 1
                if x[0] < 0:
                    ws.json(x[1])
                    after.remove(x)
            ws.frame(2, b)
            self.sent += len(b) // 2

        def ended():
            log('radio: the dongle stopped answering')
            ws.close(FAILED, 'the dongle stopped answering; it may have been unplugged, or the Pi is short of power')
            gone.set()

        tuning = None
        talk = quit_ = None
        try:
            tuning = await asyncio.to_thread(Tuning, dongle,
                                             lambda b: loop.call_soon_threadsafe(samples, b), lambda: loop.call_soon_threadsafe(ended))
            log(f'radio: {dongle.name}, tuner {dongle.tuner or "unknown"}, to {ws.w.get_extra_info("peername")[0]}')
            ws.json({'type': 'hello', 'name': f'RTL-SDR on {self.host}', 'tuner': dongle.tuner})

            async def listen():
                rate = None
                while (msg := await ws.recv()) is not None:
                    try:
                        m = json.loads(msg)
                        if not isinstance(m, dict) or m.get('type') != 'set':
                            continue
                        want = clean(m)
                    except ValueError as e:
                        ws.json({'type': 'error', 'message': f'the Pi did not understand a setting ({e})'})
                        continue
                    if want['rate'] != rate:
                        # stop first, let what was read go out, then say what the samples after this are
                        await asyncio.to_thread(tuning.halt)
                        await asyncio.sleep(0)
                        rate = want['rate']
                        ws.json({'type': 'rate', 'hz': rate})
                    moved, refused = await asyncio.to_thread(tuning.apply, want)
                    if refused:
                        log('radio:', refused)
                        ws.json({'type': 'error', 'message': str(refused)})
                    if tuning.now.get('rate', rate) != rate:    # refused: the samples are still at the old one
                        rate = tuning.now['rate']
                        ws.json({'type': 'rate', 'hz': rate})
                    self.settings = dict(tuning.now)
                    if moved:
                        after[:] = [[1, {'type': 'tuned', 'hz': want['freq']}]]

            talk, quit_ = asyncio.ensure_future(listen()), asyncio.ensure_future(gone.wait())
            await asyncio.wait({talk, quit_}, return_when=asyncio.FIRST_COMPLETED)
            if talk.done() and talk.exception() and not isinstance(talk.exception(), (OSError, EOFError)):
                log('radio: session failed:', repr(talk.exception()))
        finally:
            for t in (talk, quit_):
                if t:
                    t.cancel()
            await asyncio.shield(asyncio.to_thread(tuning.close if tuning else dongle.close))
            log('radio: released')


# ---- the certificate -------------------------------------------------------------------------------------------

def addresses():
    """This Pi's private IPv4 addresses, and the one its own hotspot uses."""
    out = {'10.42.0.1'}
    try:
        for i in json.loads(subprocess.run(['ip', '-j', '-4', 'addr'], capture_output=True, text=True, timeout=5).stdout):
            out |= {a['local'] for a in i.get('addr_info', [])}
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return sorted(a for a in out if any(ipaddress.ip_address(a) in ipaddress.ip_network(n) for n in PRIVATE))


PRIVATE = ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')


class Certificates:
    """An authority of this Pi's own, able to vouch only for this Pi's name and private addresses, and its certificate."""

    def __init__(self, folder, host):
        self.dir, self.host = Path(folder), host
        self.shown = ''
        self.ca, self.cert = self.dir / f'ca-{host}.crt', self.dir / f'server-{host}.pem'

    def openssl(self, *a, stdin=None):
        r = subprocess.run(['openssl', *map(str, a)], input=stdin, capture_output=True, text=True)
        if r.returncode:
            raise RuntimeError('openssl: ' + r.stderr.strip()[-400:])
        return r.stdout

    def make_ca(self):
        nets = ','.join(f'permitted;IP:{n.network_address}/{n.netmask}' for n in map(ipaddress.ip_network, PRIVATE))
        self.openssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', 3650,
                     '-keyout', self.ca.with_suffix('.key'), '-out', self.ca, '-subj', f'/O=Mayhem Mobile/CN=Mayhem Pi ({self.host})',
                     '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0', '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
                     '-addext', f'nameConstraints=critical,permitted;DNS:{self.host}.local,{nets}')

    def ready(self, ips):
        """Make what is missing. True when the certificate is new (first run, new address, or nearly expired)."""
        self.dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        if not self.ca.exists():
            self.make_ca()
        note = self.cert.with_suffix('.ips')
        names = ' '.join(ips)
        if self.cert.exists() and note.exists() and note.read_text() == names \
                and subprocess.run(['openssl', 'x509', '-checkend', '2592000', '-noout', '-in', self.cert], capture_output=True).returncode == 0:
            return False
        key, tmp, ext = self.cert.with_suffix('.key'), self.cert.with_suffix('.new'), self.cert.with_suffix('.ext')
        csr = self.openssl('req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', key,
                           '-subj', f'/CN={self.host}.local')
        ext.write_text('basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n'
                       f'subjectAltName=DNS:{self.host}.local,' + ','.join(f'IP:{i}' for i in ips) + '\n')
        # 820 days: Apple refuses a certificate made to last longer than 825
        crt = self.openssl('x509', '-req', '-CA', self.ca, '-CAkey', self.ca.with_suffix('.key'), '-days', 820, '-sha256',
                           '-set_serial', int.from_bytes(os.urandom(12), 'big'), '-extfile', ext, stdin=csr)
        tmp.write_text(crt + self.ca.read_text() + key.read_text())
        os.replace(tmp, self.cert)
        note.write_text(names)
        return True

    def fingerprint(self):
        """Shown on every visit to the welcome page, so worked out once: openssl is slow on a Pi and holds up the radio."""
        if not self.shown:
            self.shown = self.openssl('x509', '-in', self.ca, '-noout', '-fingerprint', '-sha256').strip().split('=', 1)[-1]
        return self.shown


class CarCertificate:
    """The certificate for the name a car's browser opens (car.py), used when a browser asks for that name."""

    def __init__(self, folder):
        self.pem, self.note = Path(folder) / 'car.pem', Path(folder) / 'car.name'
        self.name = self.ctx = self.seen = None

    def refresh(self):
        """Take up a new one. True when there was one."""
        try:
            stamp = self.pem.stat().st_mtime_ns
            if stamp == self.seen:
                return False
            ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
            ctx.load_cert_chain(self.pem)
            self.name, self.ctx, self.seen = self.note.read_text().strip(), ctx, stamp
            return True
        except FileNotFoundError:
            return False

    def pick(self, sock, name, _ctx):
        if self.ctx and name and name.lower() == self.name:
            sock.context = self.ctx


# ---- http ------------------------------------------------------------------------------------------------------

mimetypes.add_type('text/javascript', '.js')
mimetypes.add_type('application/manifest+json', '.webmanifest')
mimetypes.add_type('application/wasm', '.wasm')


class Server:
    def __init__(self, site, station, certs, host, car=None):
        self.site, self.station, self.certs, self.host, self.car = Path(site), station, certs, host, car

    async def request(self, r):
        """(method, target, headers), or None at the end of the connection."""
        raw = await asyncio.wait_for(r.readuntil(b'\r\n\r\n'), 60)
        lines = raw.decode('latin-1').split('\r\n')
        method, target, _ = lines[0].split(' ', 2)
        return method, target, {k.strip().lower(): v.strip() for k, _, v in (x.partition(':') for x in lines[1:] if x)}

    async def reply(self, w, code, body=b'', head=None, send=True):
        text = {200: 'OK', 304: 'Not Modified', 302: 'Found', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed'}[code]
        h = {'Date': formatdate(usegmt=True), 'Content-Length': len(body), 'X-Content-Type-Options': 'nosniff', **(head or {})}
        w.write((f'HTTP/1.1 {code} {text}\r\n' + ''.join(f'{k}: {v}\r\n' for k, v in h.items()) + '\r\n').encode('latin-1'))
        if send and code != 304:
            w.write(body)
        await w.drain()

    async def client(self, r, w, secure):
        try:
            while True:
                method, target, h = await self.request(r)
                if secure and h.get('upgrade', '').lower() == 'websocket':
                    await self.socket(r, w, target, h)
                    return
                if method not in ('GET', 'HEAD'):
                    await self.reply(w, 405)
                    return
                await (self.app if secure else self.welcome)(w, method == 'GET', target, h)
                if h.get('connection', '').lower() == 'close':
                    return
        except (OSError, EOFError, ValueError, asyncio.TimeoutError, asyncio.LimitOverrunError):
            pass
        finally:
            w.close()

    async def socket(self, r, w, target, h):
        # only a page from this Pi: any site you visit could otherwise ask your browser to open this
        if urlsplit(target).path != '/iq' or urlsplit(h.get('origin', '')).netloc != h.get('host') or 'sec-websocket-key' not in h:
            await self.reply(w, 403)
            return
        accept = base64.b64encode(hashlib.sha1((h['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()
        w.write(f'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n'.encode())
        s = w.get_extra_info('socket')
        if s:
            s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
            if hasattr(socket, 'TCP_USER_TIMEOUT'):     # not on a Mac, where the tests run too
                s.setsockopt(socket.IPPROTO_TCP, socket.TCP_USER_TIMEOUT, 15_000)   # a phone that walked off lets go of the radio
        q = parse_qs(urlsplit(target).query)
        await self.station.serve(WebSocket(r, w), q.get('id', [''])[0][:40], q.get('again') == ['1'])

    async def app(self, w, send, target, h):
        path = unquote(urlsplit(target).path)
        if path == '/pi/status.json':
            st = self.station
            await self.reply(w, 200, json.dumps({'host': self.host, 'inUse': st.ws is not None, 'settings': st.settings,
                                                 'samplesSent': st.sent, 'samplesLeftOut': st.left_out}).encode(),
                             {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}, send)
            return
        if path == '/pi/check':
            await self.reply(w, 200, (HERE / 'car-check.html').read_bytes(), {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}, send)
            return
        root = self.site.resolve()
        f = (root / (path.lstrip('/') + ('index.html' if path.endswith('/') else ''))).resolve()
        if not f.is_relative_to(root) or not f.is_file():
            await self.reply(w, 404, b'not found', {'Content-Type': 'text/plain'}, send)
            return
        body = await asyncio.to_thread(f.read_bytes)
        if f.name == 'index.html':      # how the page knows it has a radio here (piHost in piradio.ts)
            body = body.replace(b'<head>', f'<head>\n  <meta name="mayhem-pi" content="{html.escape(self.host)}">'.encode(), 1)
        tag = '"' + hashlib.sha1(body).hexdigest() + '"'
        head = {'Content-Type': (mimetypes.guess_type(f.name)[0] or 'application/octet-stream'), 'Cache-Control': 'no-cache', 'ETag': tag}
        if head['Content-Type'].startswith('text/'):
            head['Content-Type'] += '; charset=utf-8'
        await self.reply(w, 304 if h.get('if-none-match') == tag else 200, body, head, send)

    async def welcome(self, w, send, target, h):
        path = urlsplit(target).path
        if self.car and self.car.ctx and h.get('host', '').split(':')[0].lower() == self.car.name:   # nothing to trust first there
            await self.reply(w, 302, b'', {'Location': f'https://{self.car.name}{PORT_NOTE}{"/pi/check" if path == "/pi/check" else "/"}'}, send)
        elif path == '/mayhem-pi.crt':
            await self.reply(w, 200, self.certs.ca.read_bytes(), {'Content-Type': 'application/x-x509-ca-cert', 'Cache-Control': 'no-store'}, send)
        elif path == '/':
            page = (HERE / 'welcome.html').read_text().replace('{{HOST}}', html.escape(self.host)).replace('{{PRINT}}', self.certs.fingerprint())
            # by the address it was reached at: a phone that cannot look up .local names still gets there
            name = re.sub(r'[^\w.\-]', '', h.get('host', '').split(':')[0]) or f'{self.host}.local'
            await self.reply(w, 200, page.replace('{{NAME}}', name + PORT_NOTE).encode(), {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}, send)
        else:
            await self.reply(w, 302, b'', {'Location': '/'}, send)


PORT_NOTE = ''


async def main(a):
    global PORT_NOTE
    PORT_NOTE = '' if a.port == 443 else f':{a.port}'
    host = a.host or socket.gethostname().split('.')[0].lower()
    if not re.fullmatch(r'[a-z0-9-]{1,63}', host):
        raise SystemExit(f'this Pi\'s name ({host}) cannot be used in an address')
    certs = Certificates(a.state, host)
    certs.ready(addresses())
    ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    ctx.load_cert_chain(certs.cert)
    car = CarCertificate(a.state)
    ctx.sni_callback = car.pick
    try:
        if car.refresh():
            log(f'in the car: https://{car.name}{PORT_NOTE}/')
    except OSError as e:                # ssl.SSLError is one: the rest works without it
        log('car certificate:', e)
    s = Server(a.site, Station(FakeDongle if a.fake else RtlDongle, host), certs, host, car)
    tls = await asyncio.start_server(lambda r, w: s.client(r, w, True), a.bind, a.port, ssl=ctx)
    plain = await asyncio.start_server(lambda r, w: s.client(r, w, False), a.bind, a.http_port)
    log(f'Mayhem Mobile at https://{host}.local{PORT_NOTE}/ (first time: http://{host}.local{"" if a.http_port == 80 else f":{a.http_port}"}/)')
    async with tls, plain:
        while True:
            await asyncio.sleep(60)
            try:                        # joined another network: the certificate has to name the new address
                if await asyncio.to_thread(lambda: certs.ready(addresses())):
                    ctx.load_cert_chain(certs.cert)
                car.refresh()
            except (RuntimeError, OSError) as e:
                log('certificate:', e)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('--site', default='/var/lib/mayhem-pi/site/current', help='the web app')
    p.add_argument('--state', default='/var/lib/mayhem-pi/tls', help='where the certificates are kept')
    p.add_argument('--host', help='the name before .local (this Pi\'s own by default)')
    p.add_argument('--bind', default=None)
    p.add_argument('--port', type=int, default=443)
    p.add_argument('--http-port', type=int, default=80)
    p.add_argument('--fake', action='store_true', help='a simulated radio, to try the rest without one')
    try:
        asyncio.run(main(p.parse_args()))
    except KeyboardInterrupt:
        sys.exit(0)
