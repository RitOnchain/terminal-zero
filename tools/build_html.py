#!/usr/bin/env python3
"""Builds the terminal page. It inlines the browser engine (web/engine.js), the data
sources (web/sources.js) and the UI (web/ui-core.js, web/ui-panels.js) into
web/terminal.src.html, and writes:

  crates/server/src/assets/terminal.html   compiled into the native binary
  docs/index.html                          the hosted page (GitHub Pages)

Run it after editing anything in web/."""
import base64
import hashlib
import re
from pathlib import Path

root = Path(__file__).resolve().parent.parent
src = (root / "web" / "terminal.src.html").read_text()
parts = ["engine.js", "sources.js", "ui-core.js", "ui-panels.js"]
bundle = "\n".join((root / "web" / p).read_text() for p in parts)
pfp = (root / "tools" / "pfp.css").read_text().strip()
for marker in ("<script>/*BUNDLE*/</script>", "/*PFP*/"):
    assert src.count(marker) == 1, f"terminal.src.html must contain {marker} once"
page = src.replace("<script>/*BUNDLE*/</script>", "<script>\n" + bundle + "</script>").replace("/*PFP*/", pfp)
# The page allows only its own inline scripts, by hash: no 'unsafe-inline', so injected markup can't run code.
scripts = re.findall(r"<script>(.*?)</script>", page, flags=re.S)
assert len(scripts) == 2 and page.count("/*SCRIPT_HASHES*/") == 1
hashes = " ".join("'sha256-" + base64.b64encode(hashlib.sha256(js.encode()).digest()).decode() + "'" for js in scripts)
page = page.replace("/*SCRIPT_HASHES*/", hashes)
for out in (root / "crates" / "server" / "src" / "assets" / "terminal.html", root / "docs" / "index.html"):
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page)
    print(f"wrote {out.relative_to(root)} ({len(page.encode()) / 1024:.1f} KB)")
