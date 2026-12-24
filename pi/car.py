#!/usr/bin/env python3
"""A name the browser in a car will open, and a certificate it trusts, for the Pi that rides along.

A Tesla's browser opens no private address (10.x, 192.168.x), by number or by name, and has no way to trust a
certificate of the Pi's own. So the Pi gets a free name at duckdns.org that leads to CAR_IP, an address no one on the
internet has and that the Pi answers itself on its hotspot (hotspot.sh), and Let's Encrypt signs for that name. Let's
Encrypt asks for proof in the name's DNS, so the Pi is never reachable from the internet.

Run by install.sh --car and by certbot, as root:
  ask       the name and DuckDNS token, from the person at the keyboard, checked with DuckDNS and kept in CONF
  name      prints the name
  auth, cleanup   certbot's hooks: put its proof in the DNS, and take it out
  deploy    hands the certificate to the server (mayhem_pi.py), which looks for a new one every minute

GPL-3.0-or-later, as the rest of Mayhem Mobile.
"""
import getpass
import json
import os
import re
import shutil
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

CONF = Path(os.environ.get('MAYHEM_CAR', '/etc/mayhem-pi-car.json'))
TLS = Path(os.environ.get('MAYHEM_TLS', '/var/lib/mayhem-pi/tls'))
LIVE = '/etc/letsencrypt/live/mayhem-car'
API = 'https://www.duckdns.org/update'
CAR_IP = '240.3.3.4'                # as in hotspot.sh: in a block no network uses, but not one of the private ones
SETTLE_S = 60                       # for DuckDNS's name servers to agree before Let's Encrypt looks


def clean_name(s):
    """'https://My-Car.duckdns.org/' or 'my-car' -> 'my-car'; None when it cannot be one."""
    s = re.sub(r'^https?://', '', s.strip().lower()).split('/')[0].removesuffix('.duckdns.org')
    return s if re.fullmatch(r'[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?', s) else None


def duckdns(conf, **what):
    """One update. The token never goes in an error: the address asked for holds it."""
    try:
        with urlopen(f'{API}?{urlencode({"domains": conf["name"], "token": conf["token"], **what})}', timeout=30) as r:
            return r.read().decode(errors='replace').strip().startswith('OK')
    except OSError as e:
        raise SystemExit(f'could not reach duckdns.org ({type(e).__name__})') from None


def load():
    return json.loads(CONF.read_text())


def save(conf):
    fd = os.open(CONF, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(conf, f)


def ask():
    if CONF.exists():
        if duckdns(load(), ip=CAR_IP):
            return
        print('DuckDNS no longer accepts the name and token kept here.')
    print('Sign in at https://www.duckdns.org, add a domain (any name that is free), and copy the token at the top of that page.')
    for _ in range(3):
        name = clean_name(input('Your DuckDNS name: '))
        if not name:
            print('That cannot be a DuckDNS name: letters, digits and dashes only.')
            continue
        conf = {'name': name, 'token': getpass.getpass('Your DuckDNS token (not shown as you type): ').strip()}
        if duckdns(conf, ip=CAR_IP):
            save(conf)
            return
        print('DuckDNS did not accept that name and token together.')
    raise SystemExit('no name was set up')


def deploy(live):
    TLS.mkdir(parents=True, exist_ok=True)
    pem = (Path(live) / 'fullchain.pem').read_text() + (Path(live) / 'privkey.pem').read_text()
    for name, text in (('car.name', f'{load()["name"]}.duckdns.org'), ('car.pem', pem)):
        fd, tmp = tempfile.mkstemp(dir=TLS)     # readable by its owner alone, and never a half-written certificate
        with os.fdopen(fd, 'w') as f:
            f.write(text)
        owner = TLS.stat()
        shutil.chown(tmp, owner.st_uid, owner.st_gid)
        os.replace(tmp, TLS / name)


def main(verb):
    if verb == 'ask':
        ask()
    elif verb == 'name':
        print(f'{load()["name"]}.duckdns.org')
    elif verb == 'auth':
        if not duckdns(load(), txt=os.environ['CERTBOT_VALIDATION']):
            raise SystemExit('DuckDNS refused the proof')
        time.sleep(SETTLE_S)
    elif verb == 'cleanup':
        duckdns(load(), txt='', clear='true')
    elif verb == 'deploy':
        deploy(os.environ.get('RENEWED_LINEAGE', LIVE))
    else:
        raise SystemExit(__doc__)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '')
