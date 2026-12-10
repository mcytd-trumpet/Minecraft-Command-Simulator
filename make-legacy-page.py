"""Builds legacy.html: the same page as index.html but wired straight to the nomodule bundle.

The real page relies on `nomodule`, which a current Chrome ignores, so this copy is what the
old-engine test loads to exercise the legacy path.
"""
import re
import shutil
import sys
from pathlib import Path

dist = Path(sys.argv[1] if len(sys.argv) > 1 else 'dist-android')
out = Path(sys.argv[2] if len(sys.argv) > 2 else '/tmp/legacy-www')

if out.exists():
    shutil.rmtree(out)
shutil.copytree(dist, out)

src = (out / 'index.html').read_text()
poly = re.search(r'id="vite-legacy-polyfill" src="\./([^"]+)"', src).group(1)
entry = re.search(r'id="vite-legacy-entry" data-src="\./([^"]+)"', src).group(1)
css = re.search(r'href="\./(assets/index-[^"]+\.css)"', src).group(1)
csp = re.search(r'<meta http-equiv="Content-Security-Policy"[^>]+>', src).group(0)
inline = re.findall(r'<script>\s*/\* (?:Old Android WebViews|Second half).*?</script>', src, re.S)
inline = '\n    '.join(inline)

html = f"""<!doctype html>
<html lang="en">
  <head>
    {csp}
    {inline}
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
    <title>MC Command Simulator</title>
    <link rel="stylesheet" href="./{css}" />
  </head>
  <body>
    <div id="root"></div>
    <script src="./{poly}"></script>
    <script>System.import("./{entry}")</script>
  </body>
</html>
"""
(out / 'legacy.html').write_text(html)
print('legacy.html ->', poly, entry, 'inline blocks:', len(inline.split('<script>')) - 1)
