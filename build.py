#!/usr/bin/env python3
"""Build dist/Delivery Desk.html, a single offline file, from src/.

    python3 build.py --fetch    # download SheetJS 0.20.3 from cdn.sheetjs.com (or use one already
                                # saved in src/vendor/), pin its checksum, then build
    python3 build.py            # build with the SheetJS 0.20.3 file already in src/vendor/

Only SheetJS 0.20.3 is used: 0.18.5, the last version on npm, has known security issues
(CVE-2023-30533, CVE-2024-22363).
Every vendor file is checked against src/vendor/SHA256SUMS before it is inlined.
"""
import argparse
import base64
import hashlib
import pathlib
import re
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / 'src'
VENDOR = SRC / 'vendor'
DIST = ROOT / 'dist'
SUMS_FILE = VENDOR / 'SHA256SUMS'
CURRENT = '0.20.3'
FETCH_URL = f'https://cdn.sheetjs.com/xlsx-{CURRENT}/package/dist/xlsx.full.min.js'


def vendor_file(version):
    return VENDOR / f'xlsx-{version}.full.min.js'


def fail(msg):
    sys.exit('build.py: ' + msg)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def pinned_sums():
    sums = {}
    if SUMS_FILE.exists():
        for line in SUMS_FILE.read_text().splitlines():
            parts = line.split()
            if len(parts) == 2:
                sums[parts[1]] = parts[0]
    return sums


def check_and_pin(target, data):
    if not data.startswith(b'/*! xlsx.js') or CURRENT.encode() not in data:
        fail(f'{target.name} does not look like SheetJS {CURRENT}')
    digest = sha256(data)
    sums = pinned_sums()
    if target.name in sums:
        if sums[target.name] != digest:
            fail(f'checksum mismatch: src/vendor/SHA256SUMS has {sums[target.name]}, the file is {digest}')
        return
    with SUMS_FILE.open('a') as f:
        f.write(f'{digest}  {target.name}\n')
    print(f'Pinned {target.name} in src/vendor/SHA256SUMS: {digest}')


def fetch():
    target = vendor_file(CURRENT)
    VENDOR.mkdir(exist_ok=True)
    if target.exists():
        # Already downloaded by hand (for example with curl): just check and pin it.
        print(f'Using the existing {target.relative_to(ROOT)}')
        check_and_pin(target, target.read_bytes())
        return
    print(f'Downloading SheetJS {CURRENT} from {FETCH_URL}')
    # The CDN refuses Python's default User-Agent, so identify as curl, which it accepts.
    req = urllib.request.Request(FETCH_URL, headers={'User-Agent': 'curl/8.7.1', 'Accept': '*/*'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
    except Exception as e:  # noqa: BLE001 - show a usable next step for any network error
        fail(f'download failed ({e}). Download it by hand instead:\n'
             f'  curl -fL -o "{target.relative_to(ROOT)}" {FETCH_URL}\n'
             f'then run: python3 build.py --fetch')
    check_and_pin(target, data)
    target.write_bytes(data)


def load_vendor(version):
    path = vendor_file(version)
    data = path.read_bytes()
    expected = pinned_sums().get(path.name)
    if not expected:
        fail(f'src/vendor/SHA256SUMS has no entry for {path.name}')
    if sha256(data) != expected:
        fail(f'{path.name} does not match src/vendor/SHA256SUMS')
    return data.decode('utf-8')


def script_tag(js, label):
    # Escape "</script" so inlined code can never close its own tag.
    js = js.replace('\r\n', '\n').replace('\r', '\n')
    safe = re.sub(r'</(script)', r'<\\/\1', js, flags=re.I)
    body = f'/* {label} */\n{safe}\n'
    digest = base64.b64encode(hashlib.sha256(body.encode('utf-8')).digest()).decode('ascii')
    return f'<script>{body}</script>', f"'sha256-{digest}'"


def build():
    for f in (SRC / 'index.html', SRC / 'core.js', SRC / 'app.js'):
        if not f.exists():
            fail(f'missing {f.relative_to(ROOT)}')
    if vendor_file(CURRENT).exists():
        version = CURRENT
    else:
        fail(f'src/vendor/{vendor_file(CURRENT).name} is missing. Run: python3 build.py --fetch')
    sheetjs = load_vendor(version)

    html = (SRC / 'index.html').read_text(encoding='utf-8').replace('\r\n', '\n')
    html = re.sub(r'<!-- build:remove-start.*?<!-- build:remove-end -->\n?', '', html, flags=re.S)
    hashes = []
    for i, name in enumerate(('core.js', 'app.js')):
        marker = f'<!-- build:inline {name} -->\n<script src="{name}"></script>'
        if marker not in html:
            fail(f'src/index.html has no build:inline marker for {name}')
        code, code_hash = script_tag((SRC / name).read_text(encoding='utf-8'), f'Delivery Desk {name}')
        if i == 0:
            vcode, vhash = script_tag(sheetjs, f'SheetJS Community Edition {version}, Apache-2.0')
            hashes.append(vhash)
            code = vcode + '\n' + code
        hashes.append(code_hash)
        html = html.replace(marker, code)
    csp_marker = '<!-- build:csp -->'
    if csp_marker not in html:
        fail('src/index.html has no build:csp marker')
    csp = (
        "default-src 'none'; "
        f"script-src {' '.join(hashes)}; "
        "style-src 'unsafe-inline'; "
        "img-src data:; "
        "connect-src 'none'; "
        "object-src 'none'; "
        "base-uri 'none'; "
        "form-action 'none'"
    )
    html = html.replace(csp_marker, f'<meta http-equiv="Content-Security-Policy" content="{csp}">')
    DIST.mkdir(exist_ok=True)
    out = DIST / 'Delivery Desk.html'
    out.write_text(html, encoding='utf-8', newline='\n')
    print(f'Wrote {out.relative_to(ROOT)} ({len(html):,} bytes, SheetJS {version})')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--fetch', action='store_true', help=f'download SheetJS {CURRENT} into src/vendor/ before building')
    args = ap.parse_args()
    if args.fetch:
        fetch()
    build()


if __name__ == '__main__':
    main()
