"""Tests for scripts/research_verify.py (the Research tab's source check) and yahoo_fetch.py's research
mode, with a fake web. Run: python -m unittest discover -s test -p 'test_*.py'"""

import json
import os
import pathlib
import sys
import tempfile
import unittest
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'scripts'))
import research_verify as rv  # noqa: E402
import yahoo_fetch as yf  # noqa: E402

FILLER = '<p>' + ('Singapore banks reported results this week. ' * 20) + '</p>'
ARTICLE = ('<html><head><script>var t = "target of S$99";</script></head><body>' + FILLER +
           '<p>Maybank kept its <b>buy</b> call with a target price of S$82.00, citing fee income.</p>' + FILLER + '</body></html>')


class FakeWeb:
    def __init__(self, pages):
        self.pages = pages
        self.calls = []

    def get(self, url, timeout=None, params=None):
        self.calls.append(url)
        page = self.pages.get(url)
        if isinstance(page, Exception):
            raise page
        if page is None:
            return SimpleNamespace(status_code=403, content=b'Forbidden')
        return SimpleNamespace(status_code=200, content=page.encode())


def state(rows):
    return {'items': {'D05.SI': {'targets': rows}}, 'indexes': {}}


class VerifyTest(unittest.TestCase):
    def test_quote_found_across_tags_and_entities(self):
        web = FakeWeb({'https://bt.example.sg/a': ARTICLE})
        checks = rv.verify(state([{'url': 'https://bt.example.sg/a', 'quote': 'Maybank kept its buy call with a target price of S$82.00'}]), session=web, pause=0)
        self.assertEqual(list(checks.values()), ['found'])

    def test_quote_not_on_the_page_and_not_from_a_script(self):
        web = FakeWeb({'https://bt.example.sg/a': ARTICLE})
        checks = rv.verify(state([
            {'url': 'https://bt.example.sg/a', 'quote': 'Maybank raised its target price to S$95'},
            {'url': 'https://bt.example.sg/a', 'quote': 'target of S$99'},  # only inside a <script>
        ]), session=web, pause=0)
        self.assertEqual(sorted(checks.values()), ['not-found', 'not-found'])
        self.assertEqual(web.calls, ['https://bt.example.sg/a'])  # each page fetched once

    def test_blocked_pages_and_walls_are_not_checked(self):
        web = FakeWeb({'https://wall.example.com/x': '<html><body>Subscribe to read</body></html>', 'https://down.example.com/y': OSError('no route')})
        checks = rv.verify(state([
            {'url': 'https://wall.example.com/x', 'quote': 'a target of S$82'},
            {'url': 'https://down.example.com/y', 'quote': 'a target of S$82'},
            {'url': 'https://gone.example.com/z', 'quote': 'a target of S$82'},  # 403
            {'url': 'http://127.0.0.1/z', 'quote': 'a target of S$82'},  # never fetched
        ]), session=web, pause=0)
        self.assertEqual(set(checks.values()), {'blocked'})
        self.assertNotIn('http://127.0.0.1/z', web.calls)

    def test_a_pdf_is_not_checked(self):
        web = FakeWeb({'https://www.dbs.com/q3.pdf': '%PDF-1.7 binary ' + 'x' * 2000})
        checks = rv.verify(state([{'url': 'https://www.dbs.com/q3.pdf', 'quote': 'net interest margin of 2.13%'}]), session=web, pause=0)
        self.assertEqual(list(checks.values()), ['blocked'])

    def test_rows_already_checked_are_skipped(self):
        rows = list(rv.rows_of(state([{'url': 'https://a.example.com', 'quote': 'q', 'check': 'found'}, {'url': 'https://b.example.com', 'quote': 'q', 'check': 'blocked'}])))
        self.assertEqual(rows, [('https://b.example.com', 'q')])

    def test_numbers_with_thousands_separators(self):
        self.assertTrue(rv.quote_on('an STI target of 4,800', rv.page_text('<p>' + 'x ' * 300 + 'an STI target of 4800 points</p>')))


class YahooResearchTest(unittest.TestCase):
    def test_downloads_the_plan_and_writes_failures(self):
        class Yahoo:
            def __init__(self):
                self.calls = []

            def get(self, url, params=None, timeout=None):
                self.calls.append((url, dict(params or {})))
                if 'BAD' in url:
                    return SimpleNamespace(status_code=500, text='oops')
                return SimpleNamespace(status_code=200, text=json.dumps({'ok': url}))

        web = Yahoo()
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp) / 'raw'
            plan = pathlib.Path(tmp) / 'plan.json'
            plan.write_text(json.dumps({'summary': ['D05.SI', '^STI', 'BAD'], 'history': ['D05.SI'], 'types': ['annualNetIncome']}))
            orig = yf.time.sleep
            yf.time.sleep = lambda s: None
            try:
                yf.research(plan, out, session=web, crumb='c')
            finally:
                yf.time.sleep = orig
            self.assertEqual(sorted(p.name for p in out.iterdir()), ['%5ESTI_summary.json', 'BAD_summary.json', 'D05.SI_history.json', 'D05.SI_summary.json'])
            self.assertIn('error', json.loads((out / 'BAD_summary.json').read_text()))
        summary = [c for c in web.calls if 'quoteSummary/D05.SI' in c[0]][0]
        self.assertEqual(summary[1]['modules'], yf.RESEARCH_MODULES)
        self.assertEqual(summary[1]['crumb'], 'c')
        hist = [c for c in web.calls if 'timeseries' in c[0]][0]
        self.assertEqual(hist[1]['type'], 'annualNetIncome')


if __name__ == '__main__':
    unittest.main()
