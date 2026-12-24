#!/usr/bin/env python3
"""Fetch the web app this Pi serves from where it is published, whole or not at all.

The published site lists its own files (precache.json, written for the offline copy). They are saved beside the copy in
use, which is only swapped once every one has arrived, so a dropped connection leaves the Pi as it was.
"""
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
from pathlib import Path

SITE = 'https://aediliss.github.io/mayhem-mobile/'


WAITS = (1, 2, 4, 8, 16)   # seconds between tries


def get(url):
    """One file. A busy server or a dropped connection is tried again; a file that isn't there is not."""
    for wait in (*WAITS, None):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return r.read()
        except (OSError, HTTPException) as e:   # HTTPError, URLError and timeouts are all OSErrors
            passing = e.code in (408, 429) or e.code >= 500 if isinstance(e, urllib.error.HTTPError) else True
            if wait is None or not passing:
                raise
            time.sleep(wait)


def update(base, folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    current = folder / 'current'
    listing = get(base + 'precache.json')
    want = json.loads(listing)
    commit = want['commit']
    if not (isinstance(commit, str) and commit.isalnum()):
        raise SystemExit('the published file list is not one this understands')
    if current.exists() and current.resolve().name == commit:
        print(f'already up to date ({commit})')
        return False
    new = folder / commit
    shutil.rmtree(new, ignore_errors=True)
    new.mkdir()
    root = new.resolve()

    def one(name):
        f = (root / name).resolve()
        if not f.is_relative_to(root):
            raise SystemExit(f'refusing a file outside the app: {name}')
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(get(base + name.removeprefix('./')))

    try:
        with ThreadPoolExecutor(6) as pool:
            list(pool.map(one, [*want['files'], './sw.js']))
        if not (new / 'index.html').is_file():
            raise SystemExit('the published app has no index.html')
        (new / 'precache.json').write_bytes(listing)
    except BaseException:
        shutil.rmtree(new, ignore_errors=True)
        raise
    old = current.resolve().name if current.exists() else None
    link = folder / 'next'
    link.unlink(missing_ok=True)
    link.symlink_to(commit)
    os.replace(link, current)
    if old and old != commit:
        shutil.rmtree(folder / old, ignore_errors=True)
    print(f'updated to {commit}')
    return True


if __name__ == '__main__':
    try:
        update(sys.argv[2] if len(sys.argv) > 2 else SITE, sys.argv[1] if len(sys.argv) > 1 else '/var/lib/mayhem-pi/site')
    except (OSError, HTTPException) as e:
        raise SystemExit(f'could not fetch the app: {e}')
