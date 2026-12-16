# Paper Trader

The AI funds were paused by the owner on 16 Dec 2026, ending their frozen test early (README → *The AI
funds are paused*). Don't resume them or change how they decide (prompts, models, styles, decisions per
day, limits, learning rules or `symbols.json`) without asking the owner first. Real-money trading stays
off: never set `TIGER_LIVE_TRADING`. The Research tab (`research.js`, `research.yml`) is separate: it
never trades and never reaches the funds.

Every push to `main` runs the live fund workflow (`prices.yml`). Run `node --test` and
`python -m unittest discover -s test -p 'test_*.py'` before pushing.
