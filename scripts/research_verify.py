"""Checks the Research tab's sources: opens each page a target price or a figure came from and looks for
the quote the research call copied from it (research.js). Run by research.yml after
`research.mjs gather`; `research.mjs finish` then marks each row:

  found      the quote is on the page
  not-found  the page opened but the quote isn't on it: the page shows it apart and leaves it out of
             the summary
  blocked    the page didn't open, or showed too little text to tell (a paywall, Cloudflare, a page
             built by script), or is a PDF (results releases): shown as unchecked

Pages are fetched like the feeds (curl_cffi impersonating Chrome), once each, only public web pages
(page_fetch.public_url), at most MAX_PAGES a run. Prints counts only.

Usage: python scripts/research_verify.py <research.json> <checks.json>
"""

import html
import json
import pathlib
import re
import sys
import time

from page_fetch import public_url, page_session

MAX_PAGES = 120
MAX_BYTES = 3_000_000
MIN_TEXT = 400  # characters of text: less than this is a wall, not an article


def page_text(body):
    """The words of an HTML page, lower-cased, without tags, scripts or styles."""
    text = re.sub(r"(?is)<(script|style|noscript)\b.*?</\1>", " ", body)
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    return norm(html.unescape(text))


def norm(text):
    text = str(text or "").lower()
    text = text.translate({0x2019: "'", 0x2018: "'", 0x201C: '"', 0x201D: '"', 0x2013: "-", 0x2014: "-", 0xA0: " "})
    text = re.sub(r"(\d),(?=\d{3}\b)", r"\1", text)  # 1,234 -> 1234
    text = re.sub(r"[^a-z0-9.%$ ]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def quote_on(quote, text):
    q = norm(quote).strip(". ")
    if not q:
        return False
    if q in text:
        return True
    # tags can split a sentence oddly: accept every number of the quote plus nearly all of its words
    words = q.split()
    numbers = [w for w in words if re.search(r"\d", w)]
    have = set(text.split())
    return all(n.strip(".%$") in text for n in numbers) and sum(w in have for w in words) >= 0.9 * len(words)


def rows_of(state):
    """Every (url, quote) the page shows: stocks' targets and figures, indexes' targets and valuation."""
    for entry in list(state.get("items", {}).values()) + list(state.get("indexes", {}).values()):
        for key in ("targets", "figures", "valuation"):
            for row in entry.get(key) or []:
                if row.get("url") and row.get("quote") and row.get("check") not in ("found", "not-found"):
                    yield row["url"], row["quote"]


def verify(state, session=None, pause=0.5):
    pairs = list(dict.fromkeys(rows_of(state)))
    urls = list(dict.fromkeys(u for u, _ in pairs))[:MAX_PAGES]
    session = session or page_session()
    texts = {}
    for url in urls:
        if not public_url(url):
            texts[url] = None
            continue
        try:
            res = session.get(url, timeout=20)
            content = (res.content or b"")[:MAX_BYTES]
            if content.lstrip()[:5] == b"%PDF-":  # a results release: its text can't be read here, so it isn't checked
                texts[url] = None
                continue
            text = page_text(content.decode("utf-8", "replace")) if res.status_code == 200 else ""
            texts[url] = text if len(text) >= MIN_TEXT else None
        except Exception:  # noqa: BLE001 - never printed: it may name the site
            texts[url] = None
        time.sleep(pause)
    checks = {}
    for url, quote in pairs:
        text = texts.get(url)
        checks[f"{url}\n{quote}"] = "blocked" if text is None else "found" if quote_on(quote, text) else "not-found"
    return checks


def main():
    state = json.loads(pathlib.Path(sys.argv[1]).read_text())
    checks = verify(state)
    pathlib.Path(sys.argv[2]).write_text(json.dumps(checks))
    counts = {k: sum(v == k for v in checks.values()) for k in ("found", "not-found", "blocked")}
    print(f"Research sources: {counts['found']} quotes found on their page, {counts['not-found']} not found, {counts['blocked']} pages couldn't be checked.")


if __name__ == "__main__":
    main()
