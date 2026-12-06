#!/usr/bin/env python3
"""Validate local project references and JavaScript syntax without dependencies."""

from __future__ import annotations

import html.parser
import pathlib
import re
import shutil
import subprocess
import sys
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
SKIP_SCHEMES = {"http", "https", "mailto", "tel", "data", "javascript", "blob"}


class ReferenceParser(html.parser.HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.references: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        for name, value in attrs:
            if value and name in {"src", "href", "poster"}:
                self.references.append((tag, value.strip()))

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)


def is_external(reference: str) -> bool:
    parsed = urllib.parse.urlsplit(reference)
    return bool(parsed.scheme and parsed.scheme.lower() in SKIP_SCHEMES) or reference.startswith("//")


def resolve_local(reference: str, base: pathlib.Path) -> pathlib.Path | None:
    if not reference or reference.startswith("#") or is_external(reference):
        return None
    path = urllib.parse.unquote(urllib.parse.urlsplit(reference).path)
    if not path:
        return None
    candidate = ROOT / path.lstrip("/") if path.startswith("/") else base / path
    return candidate.resolve()


def main() -> int:
    errors: list[str] = []
    html_file = ROOT / "index.html"
    css_file = ROOT / "styles.css"
    if not html_file.is_file() or not css_file.is_file():
        print("ERROR: run this check from a complete repository containing index.html and styles.css")
        return 1

    parser = ReferenceParser()
    parser.feed(html_file.read_text(encoding="utf-8"))
    parser.close()
    for tag, reference in parser.references:
        target = resolve_local(reference, ROOT)
        if target is not None and not target.exists():
            errors.append(f"index.html: missing {tag} reference {reference!r}")

    css = css_file.read_text(encoding="utf-8")
    for match in re.finditer(r"url\(\s*(['\"]?)(.*?)\1\s*\)", css, re.IGNORECASE):
        reference = match.group(2).strip()
        target = resolve_local(reference, css_file.parent)
        if target is not None and not target.exists():
            line = css.count("\n", 0, match.start()) + 1
            errors.append(f"styles.css:{line}: missing url() reference {reference!r}")

    node = shutil.which("node")
    if not node:
        errors.append("Node.js is required to validate JavaScript syntax (Node.js 18+ recommended)")
    else:
        js_files = sorted((ROOT / "scripts").rglob("*.js"))
        for js_file in js_files:
            result = subprocess.run(
                [node, "--check", str(js_file)],
                cwd=ROOT,
                capture_output=True,
                text=True,
                check=False,
            )
            if result.returncode:
                detail = (result.stderr or result.stdout).strip()
                errors.append(f"{js_file.relative_to(ROOT)}: JavaScript syntax error\n{detail}")
        print(f"Checked JavaScript syntax in {len(js_files)} files.")

    if errors:
        print("Repository checks failed:")
        for error in errors:
            print(f"  - {error}")
        return 1

    print(f"Validated {len(parser.references)} local/external HTML references and CSS asset paths.")
    print("Repository checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
