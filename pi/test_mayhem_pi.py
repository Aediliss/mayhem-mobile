"""python3 -m unittest discover pi : the Pi's server against a simulated dongle, over real TLS and WebSocket."""
import asyncio
import base64
import http.server
import json
import os
import ssl
import struct
import subprocess
import tempfile
import threading
import time
import unittest
import unittest.mock
from pathlib import Path

import car
import mayhem_pi as mp
import update_site

SET = {'type': 'set', 'rate': 1_024_000, 'freq': 98_000_000, 'gain': 300, 'ppm': 0, 'direct': False, 'rtlAgc': False, 'bias': False}


class Dongle:
    """Records what it is told. Every sample is a byte that counts its reads, so a leftover would show."""
    name, tuner = 'Test', 'R820T/R820T2'
    log = []
    speed = 200           # buffers a second
    dies = False
    refuse = None

    def __init__(self):
        self.stop = threading.Event()
        self.reads = 0
        Dongle.log = []

    def call(self, name, value):
        self.log.append((name, value))
        if name == 'set_center_freq' and value == 13:
            raise mp.RadioError('set center freq 13 was refused (-1)')
        if name == self.refuse:
            raise mp.RadioError(f'{name} {value} was refused (-1)')

    def read(self, cb, size):
        self.log.append(('read', size))
        self.stop.clear()
        self.reads += 1
        while not self.stop.is_set():
            cb(bytes([self.reads]) * size)
            if self.dies:
                return
            self.stop.wait(1 / self.speed)

    def cancel(self):
        self.stop.set()

    def close(self):
        self.log.append(('close', 0))


class Page:
    """A browser's end of the socket."""
    @classmethod
    async def dial(cls, t, origin=None, query=''):
        self = cls()
        self.r, self.w = await asyncio.open_connection('127.0.0.1', t.port, ssl=t.trust, server_hostname='testpi.local')
        self.w.write(f'GET /iq{query} HTTP/1.1\r\nHost: testpi.local\r\nOrigin: {origin or "https://testpi.local"}\r\nUpgrade: websocket\r\n'
                     f'Connection: Upgrade\r\nSec-WebSocket-Key: {base64.b64encode(b"x" * 16).decode()}\r\n\r\n'.encode())
        self.head = (await self.r.readuntil(b'\r\n\r\n')).decode()
        return self

    def send(self, m):
        b, mask = json.dumps(m).encode(), b'\x01\x02\x03\x04'
        self.w.write(bytes([0x81, 0x80 | 126]) + struct.pack('>H', len(b)) + mask + bytes(c ^ mask[i & 3] for i, c in enumerate(b)))

    async def recv(self):
        """A dict (text), bytes (samples), or ('close', code)."""
        a, n = await asyncio.wait_for(self.r.readexactly(2), 5)
        n = struct.unpack('>H', await self.r.readexactly(2))[0] if n == 126 else struct.unpack('>Q', await self.r.readexactly(8))[0] if n == 127 else n
        b = await self.r.readexactly(n)
        return json.loads(b) if a & 15 == 1 else b if a & 15 == 2 else ('close', struct.unpack('>H', b[:2])[0])

    async def until(self, kind):
        """Messages up to and including the first of this kind."""
        out = []
        while True:
            out.append(await self.recv())
            m = out[-1]
            if (isinstance(m, dict) and m['type'] == kind) or (isinstance(m, bytes) and kind == 'samples') or (isinstance(m, tuple) and kind == 'close'):
                return out


class ServerTest(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        d = Path(cls.tmp.name)
        (d / 'site').mkdir()
        (d / 'site/index.html').write_text('<!DOCTYPE html><html><head><title>x</title></head></html>')
        (d / 'site/app.js').write_text('1')
        (d / 'secret').write_text('no')
        cls.certs = mp.Certificates(d / 'tls', 'testpi')
        cls.certs.ready(['10.42.0.1', '192.168.1.5'])

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    async def asyncSetUp(self):
        Dongle.dies, Dongle.speed = False, 200
        ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        ctx.load_cert_chain(self.certs.cert)
        self.station = mp.Station(Dongle, 'testpi')
        s = mp.Server(Path(self.tmp.name) / 'site', self.station, self.certs, 'testpi')
        self.srv = await asyncio.start_server(lambda r, w: s.client(r, w, True), '127.0.0.1', 0, ssl=ctx)
        self.plain = await asyncio.start_server(lambda r, w: s.client(r, w, False), '127.0.0.1', 0)
        self.port = self.srv.sockets[0].getsockname()[1]
        self.trust = ssl.create_default_context(cafile=self.certs.ca)

    async def asyncTearDown(self):
        self.srv.close()
        self.plain.close()

    async def get(self, path, head='', port=None, tls=True):
        r, w = await asyncio.open_connection('127.0.0.1', port or self.port, ssl=self.trust if tls else None, server_hostname='testpi.local' if tls else None)
        w.write(f'GET {path} HTTP/1.1\r\nHost: testpi.local\r\nConnection: close\r\n{head}\r\n'.encode())
        raw = await r.read()
        w.close()
        h, _, body = raw.partition(b'\r\n\r\n')
        return int(h.split()[1]), h.decode(), body

    async def test_settings_reach_the_dongle_and_samples_come_back(self):
        p = await Page.dial(self)
        self.assertIn('101', p.head)
        self.assertEqual(await p.recv(), {'type': 'hello', 'name': 'RTL-SDR on testpi', 'tuner': 'R820T/R820T2'})
        p.send(SET)
        got = await p.until('tuned')
        self.assertEqual(got[0], {'type': 'rate', 'hz': 1_024_000})
        self.assertEqual(got[-1], {'type': 'tuned', 'hz': 98_000_000})
        self.assertEqual(Dongle.log, [('set_bias_tee', 0), ('set_sample_rate', 1_024_000), ('set_center_freq', 98_000_000), ('set_tuner_gain_mode', 1),
                                      ('set_tuner_gain', 300), ('set_agc_mode', 0), ('set_bias_tee', 0), ('read', 65536)])
        Dongle.log.clear()
        p.send({**SET, 'freq': 7_100_000, 'direct': True})
        await p.until('tuned')
        self.assertEqual(Dongle.log, [('set_direct_sampling', 2), ('set_center_freq', 7_100_000)])
        Dongle.log.clear()
        p.send(SET)
        await p.until('tuned')
        self.assertEqual(Dongle.log, [('set_direct_sampling', 0), ('set_center_freq', 98_000_000), ('set_tuner_gain_mode', 1), ('set_tuner_gain', 300)])
        p.w.close()

    async def test_no_sample_of_the_old_rate_follows_the_new_rate(self):
        Dongle.speed = 5000
        p = await Page.dial(self)
        await p.recv()
        p.send(SET)
        await p.until('samples')
        for i, rate in enumerate((250_000, 2_400_000, 1_024_000)):
            p.send({**SET, 'rate': rate})
            await p.until('rate')
            self.assertEqual((await p.until('samples'))[-1][0], i + 2)
        p.w.close()

    async def test_last_page_to_ask_has_the_radio(self):
        a = await Page.dial(self)
        a.send(SET)
        await a.until('samples')
        b = await Page.dial(self)
        self.assertEqual((await a.until('close'))[-1], ('close', mp.TAKEN))
        b.send(SET)
        await b.until('samples')
        b.w.close()
        for _ in range(100):
            if self.station.ws is None:
                break
            await asyncio.sleep(0.02)
        self.assertIsNone(self.station.ws)
        self.assertEqual(Dongle.log[-2:], [('set_bias_tee', 0), ('close', 0)])

    async def test_a_page_coming_back_by_itself_takes_nothing(self):
        a = await Page.dial(self, query='?id=a')
        a.send(SET)
        await a.until('samples')
        late = await Page.dial(self, query='?id=b&again=1')
        self.assertEqual(await late.recv(), ('close', mp.TAKEN))
        a.send({**SET, 'freq': 99_000_000})
        await a.until('tuned')                                          # a never noticed
        same = await Page.dial(self, query='?id=a&again=1')             # its own old connection is no reason to refuse it
        self.assertEqual((await same.recv())['type'], 'hello')
        same.w.close()

    async def test_a_page_that_reads_nothing_does_not_keep_the_radio(self):
        asleep = await Page.dial(self)
        asleep.send(SET)
        await asleep.until('samples')
        await asyncio.sleep(1.5)                                        # its socket fills up
        b = await Page.dial(self)
        self.assertEqual((await b.recv())['type'], 'hello')
        b.w.close()

    async def test_a_refused_setting_does_not_stop_the_rest(self):
        p = await Page.dial(self)
        await p.recv()
        p.send(SET)
        await p.until('tuned')                                          # that one's word, so the next is the one asked for below
        Dongle.refuse = 'set_sample_rate'
        try:
            p.send({**SET, 'rate': 2_400_000, 'freq': 101_000_000})
            got = await p.until('tuned')
        finally:
            Dongle.refuse = None
        self.assertEqual([m['hz'] for m in got if isinstance(m, dict) and m['type'] == 'rate'], [2_400_000, 1_024_000])   # the real one last
        self.assertTrue(any(isinstance(m, dict) and m['type'] == 'error' for m in got))
        self.assertEqual(self.station.settings['rate'], 1_024_000)
        await p.until('samples')                                        # and it is still being read
        p.send({**SET, 'rate': 2_400_000, 'freq': 101_000_000})         # asked again, it is tried again
        self.assertEqual((await p.until('rate'))[-1]['hz'], 2_400_000)
        await p.until('samples')
        await asyncio.sleep(0.05)                                       # the first samples can beat the note of it
        self.assertEqual(self.station.settings['rate'], 2_400_000)
        p.w.close()

    async def test_a_slow_network_leaves_samples_out_and_says_how_many(self):
        Dongle.speed = 3000
        p = await Page.dial(self)
        await p.recv()
        p.send({**SET, 'rate': 2_400_000})
        await asyncio.sleep(1)
        gap = (await p.until('gap'))[-1]
        self.assertGreater(gap['samples'], 0)
        self.assertGreater(self.station.left_out, 0)
        p.w.close()

    async def test_unplugged_and_refused(self):
        p = await Page.dial(self)
        await p.recv()
        p.send({**SET, 'freq': 13})
        self.assertIn('refused', (await p.until('error'))[-1]['message'])
        for bad in ({'rate': 600_000}, {'freq': 'x'}, {'gain': None}, {'rate': True}):
            p.send({**SET, **bad})
            self.assertIn('did not understand', (await p.until('error'))[-1]['message'])
        Dongle.dies = True
        p.send(SET)
        self.assertEqual((await p.until('close'))[-1], ('close', mp.FAILED))

        def none():
            raise mp.RadioError('no RTL-SDR found')
        self.station.make = none
        p = await Page.dial(self)
        self.assertEqual(await p.recv(), ('close', mp.FAILED))

    async def test_another_site_cannot_use_the_radio(self):
        self.assertIn('403', (await Page.dial(self, 'https://elsewhere.example')).head)

    async def test_the_app_is_served_and_nothing_else(self):
        code, head, body = await self.get('/')
        self.assertEqual(code, 200)
        self.assertIn(b'<meta name="mayhem-pi" content="testpi">', body)
        tag = next(x for x in head.split('\r\n') if x.startswith('ETag')).split(': ')[1]
        self.assertEqual((await self.get('/', f'If-None-Match: {tag}\r\n'))[0], 304)
        self.assertIn('text/javascript', (await self.get('/app.js?v=1'))[1])
        for path in ('/../secret', '/%2e%2e/secret', '//etc/passwd', '/none', '/..%2fsecret'):
            self.assertEqual((await self.get(path))[0], 404, path)
        self.assertEqual(json.loads((await self.get('/pi/status.json'))[2])['inUse'], False)

    async def test_first_visit_page(self):
        port = self.plain.sockets[0].getsockname()[1]
        code, _, body = await self.get('/', port=port, tls=False)
        self.assertEqual(code, 200)
        self.assertIn(self.certs.fingerprint().encode(), body)
        self.assertNotIn(b'{{', body)
        code, head, body = await self.get('/mayhem-pi.crt', port=port, tls=False)
        self.assertIn('application/x-x509-ca-cert', head)
        self.assertNotIn(b'PRIVATE', body)

    def test_the_authority_vouches_for_this_pi_only(self):
        d = Path(self.tmp.name)

        def signed(san):
            (d / 'e').write_text(f'subjectAltName={san}\nextendedKeyUsage=serverAuth\n')
            csr = subprocess.run(['openssl', 'req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', d / 'k', '-subj', '/CN=x'], capture_output=True, text=True).stdout
            crt = subprocess.run(['openssl', 'x509', '-req', '-CA', self.certs.ca, '-CAkey', self.certs.ca.with_suffix('.key'), '-set_serial', '1', '-extfile', d / 'e'],
                                 input=csr, capture_output=True, text=True).stdout
            (d / 'c').write_text(crt)
            return subprocess.run(['openssl', 'verify', '-CAfile', self.certs.ca, d / 'c'], capture_output=True).returncode == 0
        self.assertTrue(signed('DNS:testpi.local,IP:192.168.1.9'))
        self.assertFalse(signed('DNS:bank.example'))
        self.assertFalse(signed('IP:8.8.8.8'))

    def test_certificate_is_remade_only_when_needed(self):
        with tempfile.TemporaryDirectory() as t:
            c = mp.Certificates(t, 'testpi')
            self.assertTrue(c.ready(['10.42.0.1']))
            ca = c.ca.read_bytes()
            self.assertFalse(c.ready(['10.42.0.1']))
            self.assertTrue(c.ready(['10.42.0.1', '192.168.7.7']))
            self.assertEqual(c.ca.read_bytes(), ca)     # the phones that trust it still do
            self.assertEqual(os.stat(c.ca.with_suffix('.key')).st_mode & 0o77, 0)


class UpdateTest(unittest.TestCase):
    def test_whole_or_not_at_all(self):
        with tempfile.TemporaryDirectory() as t:
            src, dst = Path(t) / 'src', Path(t) / 'dst'
            (src / 'build').mkdir(parents=True)
            (src / 'index.html').write_text('one')
            (src / 'build/app.js').write_text('js')
            (src / 'sw.js').write_text('sw')

            class H(http.server.SimpleHTTPRequestHandler):
                def __init__(self, *a):
                    super().__init__(*a, directory=src)

                def log_message(self, *a):
                    pass
            srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            base = f'http://127.0.0.1:{srv.server_port}/'

            def publish(commit, files):
                (src / 'precache.json').write_text(json.dumps({'commit': commit, 'files': files}))
            publish('aaa1111', ['./index.html', './build/app.js'])
            self.assertTrue(update_site.update(base, dst))
            self.assertFalse(update_site.update(base, dst))
            self.assertEqual((dst / 'current/build/app.js').read_text(), 'js')
            (src / 'index.html').write_text('two')
            publish('bbb2222', ['./index.html', './missing.js'])
            with self.assertRaises(Exception):
                update_site.update(base, dst)
            self.assertEqual((dst / 'current/index.html').read_text(), 'one')
            publish('ccc3333', ['./index.html', '../../escaped'])
            with self.assertRaises(SystemExit):
                update_site.update(base, dst)
            publish('ddd4444', ['./index.html'])
            self.assertTrue(update_site.update(base, dst))
            self.assertEqual((dst / 'current/index.html').read_text(), 'two')
            self.assertEqual(sorted(p.name for p in dst.iterdir()), ['current', 'ddd4444'])
            srv.shutdown()

    def test_a_busy_server_is_tried_again_and_a_missing_file_is_not(self):
        asked = []

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                asked.append(self.path)
                n = asked.count(self.path)
                if self.path == '/drops' and n == 1:
                    return   # hangs up without a word
                code = 404 if self.path == '/missing' else 503 if self.path == '/down' or n < 3 else 200
                self.send_response(code)
                self.end_headers()
                self.wfile.write(b'ok')

            def log_message(self, *a):
                pass
        srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{srv.server_port}'
        with unittest.mock.patch.object(update_site, 'WAITS', (0, 0, 0)):
            self.assertEqual(update_site.get(base + '/busy'), b'ok')
            self.assertEqual(update_site.get(base + '/drops'), b'ok')
            for path, tries in (('/missing', 1), ('/down', 4)):
                with self.assertRaises(OSError):
                    update_site.get(base + path)
                self.assertEqual(asked.count(path), tries)
        srv.shutdown()


class CarTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        for k, v in (('CONF', self.d / 'car.json'), ('TLS', self.d / 'tls'), ('SETTLE_S', 0)):
            p = unittest.mock.patch.object(car, k, v)
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.tmp.cleanup)

    def cert(self, name):
        live = self.d / 'live'
        live.mkdir(exist_ok=True)
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '9', '-subj', f'/CN={name}',
                        '-addext', f'subjectAltName=DNS:{name}', '-keyout', live / 'privkey.pem', '-out', live / 'fullchain.pem'], check=True, capture_output=True)
        return live

    def test_names(self):
        for given, want in (('My-Car', 'my-car'), ('https://mycar.duckdns.org/', 'mycar'), ('a b', None), ('x/../y', 'x'), ('-a', None), ('', None), ('a.b', None)):
            self.assertEqual(car.clean_name(given), want, given)

    def test_asks_until_duckdns_agrees_and_keeps_it_private(self):
        asked = []

        def duckdns(conf, **what):
            asked.append((conf['name'], conf['token'], what))
            return conf['token'] == 'right'
        with unittest.mock.patch.object(car, 'duckdns', duckdns), unittest.mock.patch('builtins.input', side_effect=['no good', 'mycar', 'mycar']), \
                unittest.mock.patch('getpass.getpass', side_effect=['wrong', 'right']), unittest.mock.patch('builtins.print'):
            car.main('ask')
            car.main('ask')         # kept: nothing is asked again
            with unittest.mock.patch.dict(os.environ, CERTBOT_VALIDATION='proof'):
                car.main('auth')
            car.main('cleanup')
        self.assertEqual(car.CONF.stat().st_mode & 0o777, 0o600)
        self.assertEqual([a[2] for a in asked], [{'ip': '240.3.3.4'}] * 3 + [{'txt': 'proof'}, {'txt': '', 'clear': 'true'}])

    def test_the_token_is_not_in_an_error(self):
        with unittest.mock.patch.object(car, 'API', 'http://127.0.0.1:1/update'), self.assertRaises(SystemExit) as e:
            car.duckdns({'name': 'mycar', 'token': 'secret'}, ip='1.2.3.4')
        self.assertNotIn('secret', str(e.exception))

    def test_the_server_answers_to_the_cars_name_with_its_certificate(self):
        car.save({'name': 'mycar', 'token': 't'})
        car.deploy(self.cert('mycar.duckdns.org'))
        self.assertEqual((car.TLS / 'car.pem').stat().st_mode & 0o777, 0o600)
        site = self.d / 'site'
        site.mkdir()
        (site / 'index.html').write_text('<head></head>the app')

        async def go():
            certs = mp.Certificates(car.TLS, 'mayhem')
            certs.ready(['10.42.0.1'])
            c = mp.CarCertificate(car.TLS)
            self.assertTrue(c.refresh())
            self.assertFalse(c.refresh())
            ctx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
            ctx.load_cert_chain(certs.cert)
            ctx.sni_callback = c.pick
            s = mp.Server(site, mp.Station(Dongle, 'mayhem'), certs, 'mayhem', c)
            tls = await asyncio.start_server(lambda r, w: s.client(r, w, True), '127.0.0.1', 0, ssl=ctx)
            plain = await asyncio.start_server(lambda r, w: s.client(r, w, False), '127.0.0.1', 0)

            async def get(srv, name, path, trust=None):
                r, w = await asyncio.open_connection('127.0.0.1', srv.sockets[0].getsockname()[1],
                                                     **({'ssl': ssl.create_default_context(cafile=trust), 'server_hostname': name} if trust else {}))
                w.write(f'GET {path} HTTP/1.1\r\nHost: {name}\r\nConnection: close\r\n\r\n'.encode())
                got = await r.read()
                w.close()
                return got.decode()
            real = self.d / 'live/fullchain.pem'
            self.assertIn('the app', await get(tls, 'mycar.duckdns.org', '/', real))
            self.assertIn('What this browser can do', await get(tls, 'mycar.duckdns.org', '/pi/check', real))
            self.assertIn('the app', await get(tls, 'mayhem.local', '/', certs.ca))     # and everyone else as before
            self.assertIn('Location: https://mycar.duckdns.org/\r', await get(plain, 'mycar.duckdns.org', '/'))
            self.assertIn('certificate', await get(plain, 'mayhem.local', '/'))
            tls.close()
            plain.close()
        asyncio.run(go())


class HotspotTest(unittest.TestCase):
    """hotspot.sh against a stand-in for NetworkManager: `net` holds what the Wi-Fi is on, `known` whether home is in reach."""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = d = Path(self.tmp.name)
        (d / 'bin').mkdir()
        (d / 'bin/nmcli').write_text('''#!/bin/bash
cd "$STUB"; echo "$*" >> asked
case "$*" in
  *device*) n=$(cat net); [ -n "$n" ] && echo "wifi:connected:$n" || echo "wifi:disconnected:"; if [ -e phone ]; then echo "ethernet:connected:iPhone"; else echo "ethernet:unavailable:"; fi ;;
  *"connection show") printf '802-3-ethernet:Wired\\n802-11-wireless:mayhem-hotspot\\n'; [ -e profile ] && echo 802-11-wireless:Home ;;
  *"up mayhem-hotspot") echo mayhem-hotspot > net ;;
  *"down mayhem-hotspot") [ -e known ] && echo Home > net || : > net ;;
esac; exit 0
''')
        (d / 'bin/iw').write_text('''#!/bin/bash
case "$*" in dev) printf 'phy#0\\n\\tInterface wlan0\\n' ;; *"station dump") cat "$STUB/stations" ;; esac
''')
        (d / 'bin/ip').write_text('#!/bin/bash\necho "ip $*" >> "$STUB/asked"\n')
        for f in ('nmcli', 'iw', 'ip'):
            (d / 'bin' / f).chmod(0o755)
        for f in ('net', 'stations', 'profile'):
            (d / f).write_text('')

    def tearDown(self):
        self.tmp.cleanup()

    def ticks(self, n):
        for _ in range(n):
            subprocess.run(['bash', Path(mp.__file__).with_name('hotspot.sh')], check=False, timeout=20,
                           env={**os.environ, 'PATH': f'{self.d}/bin:{os.environ["PATH"]}', 'STUB': str(self.d), 'MAYHEM_RUN': str(self.d), 'MAYHEM_CAR': f'{self.d}/car', 'MAYHEM_WAIT': '0'})
        return (self.d / 'net').read_text().strip()

    def test_started_away_from_home(self):
        self.assertEqual(self.ticks(1), '')
        self.assertEqual(self.ticks(1), 'mayhem-hotspot')

    def test_a_router_restarting_does_not_trip_it(self):
        (self.d / 'net').write_text('Home')
        self.ticks(1)
        (self.d / 'net').write_text('')
        self.assertEqual(self.ticks(9), '')
        (self.d / 'net').write_text('Home')
        self.ticks(1)
        (self.d / 'net').write_text('')
        self.assertEqual(self.ticks(9), '')         # counted afresh
        self.assertEqual(self.ticks(1), 'mayhem-hotspot')

    def test_it_goes_home_once_nobody_is_on_it(self):
        self.ticks(2)
        (self.d / 'known').write_text('')
        (self.d / 'stations').write_text('Station 02:00:00:00:00:01 (on wlan0)\n')
        self.assertEqual(self.ticks(25), 'mayhem-hotspot')
        (self.d / 'stations').write_text('')
        self.assertEqual(self.ticks(19), 'mayhem-hotspot')
        self.assertEqual(self.ticks(1), 'Home')

    def test_with_nowhere_to_go_it_comes_back(self):
        self.ticks(2)
        self.assertEqual(self.ticks(20), 'mayhem-hotspot')
        self.assertIn('down mayhem-hotspot', (self.d / 'asked').read_text())
        (self.d / 'profile').unlink()
        (self.d / 'asked').write_text('')
        self.assertEqual(self.ticks(40), 'mayhem-hotspot')
        self.assertNotIn('down', (self.d / 'asked').read_text())

    def test_in_a_car_a_phone_on_a_cable_brings_it_up_and_keeps_it(self):
        (self.d / 'net').write_text('Home')
        (self.d / 'phone').write_text('')
        self.assertEqual(self.ticks(3), 'Home')     # not set up for a car: as before
        (self.d / 'car').write_text('')
        self.assertEqual(self.ticks(1), 'mayhem-hotspot')
        (self.d / 'known').write_text('')
        self.assertEqual(self.ticks(25), 'mayhem-hotspot')
        self.assertIn('ip addr replace 240.3.3.4/32 dev lo', (self.d / 'asked').read_text())
        (self.d / 'phone').unlink()
        self.assertEqual(self.ticks(20), 'Home')    # the phone gone and nobody on it


if __name__ == '__main__':
    unittest.main()
