#!/usr/bin/env python3
"""Builds the terminal page. It inlines the browser engine (web/engine.js), the data
sources (web/sources.js) and the UI (web/ui-core.js, web/ui-panels.js) into
web/terminal.src.html, and writes:

  crates/server/src/assets/terminal.html   compiled into the native binary
  docs/index.html                          the hosted page (GitHub Pages)

Run it after editing anything in web/."""
from pathlib import Path

root = Path(__file__).resolve().parent.parent
src = (root / "web" / "terminal.src.html").read_text()
parts = ["engine.js", "sources.js", "ui-core.js", "ui-panels.js"]
bundle = "\n".join((root / "web" / p).read_text() for p in parts)
pfp = (root / "tools" / "pfp.css").read_text().strip()
for marker in ("<script>/*BUNDLE*/</script>", "/*PFP*/"):
    assert src.count(marker) == 1, f"terminal.src.html must contain {marker} once"
page = src.replace("<script>/*BUNDLE*/</script>", "<script>\n" + bundle + "</script>").replace("/*PFP*/", pfp)
for out in (root / "crates" / "server" / "src" / "assets" / "terminal.html", root / "docs" / "index.html"):
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page)
    print(f"wrote {out.relative_to(root)} ({len(page.encode()) / 1024:.1f} KB)")
