# ResearchDesk, Cloudflare deployable

Standalone version of ResearchDesk for boutique research firms and RIAs.
Cloudflare Pages serves `public/`, the Worker in `src/worker.js` serves `/api/*`,
D1 stores users, sessions and each user's saved reports. No invented financial
data: US financials come live from SEC EDGAR XBRL, price from a labelled delayed
quote source.

## What it does
- Login, first account is admin with owner setup code, later sign-ups are
  Pending until admin approves. Admin header badge shows pending count,
  Users panel approves, suspends, rejects, removes. Only one active login
  per approved account, owner included: signing in on a new device revokes
  every previous session immediately, and the old device is signed out
  with a signed-in-on-another-device message on its next API call.
- Fresh landing, ResearchDesk header, search any US company, exact name in
  the box and dropdown closes on select.
- Backend sourced financials, tap a number for source popup with link that
  opens the SEC filing in a new window.
- Valuation selector, best fit recommended by industry, Apply selection
  locks exactly the ticks, weights must total 100%, 1 to 10 year horizon.
- Company-specific assumptions, deterministic model code. Growth, margin,
  capex, WACC and multiples are derived from each company's own revenue
  acceleration, margin and capex trends, FCF conversion, leverage, ROE/ROIC,
  size and SIC, with a factor table under every assumption and in the
  report. Same-industry companies do not share assumptions unless their
  evidence is truly the same. Beta is a labelled proxy from sector,
  leverage, volatility, size and quality where no market beta is connected;
  multiples start from the stock's own current multiple with a quality
  haircut, not a sector generic.
  Assumptions adjust to the selected timeframe: 1 year uses recent growth,
  margin and current multiples, 5 to 10 years fade growth toward terminal
  growth, mean-revert margin, move capex toward depreciation, normalise
  multiples, keep WACC stable, widen the bear/bull band and lower
  confidence. Moving the horizon slider updates agent assumptions live;
  analyst-set values are preserved exactly. Each assumption shows its
  horizon basis in its evidence text.
  Assumption sliders and number inputs stay in sync and update a live target
  preview immediately. The preview does not bypass the pre-report QC gate.
- One click Microsoft sample report for testers: loads live Microsoft data,
  applies the recommended models and generates a 1-year sell-side report.
- One click concise sell-side report or buy-side memo, editable after
  generation, print to PDF. No em dash, no IC decision box.
- Saved reports library per user in D1: save, list, open, edit, restore
  inputs, save changes or delete. Other users cannot open or delete a report.
- Local currency reporting, USD for US companies. Conversion later.

## Deploy, exact steps
Account needed: a free Cloudflare account. Nothing else.

```bash
cd researchdesk-cloudflare
npm install
npx wrangler login
npx wrangler d1 create researchdesk
# paste the database_id it prints into wrangler.toml
npx wrangler d1 execute researchdesk --remote --file=migrations/0001_init.sql
npx wrangler d1 execute researchdesk --remote --file=migrations/0002_saved_reports.sql
npx wrangler d1 execute researchdesk --remote --file=migrations/0003_annual_report_cache.sql
npx wrangler d1 execute researchdesk --remote --file=migrations/0004_india_company_cache.sql
npx wrangler pages project create researchdesk
npx wrangler pages secret put OWNER_SETUP_CODE --project-name researchdesk
npx wrangler pages deploy public --project-name researchdesk
```

Cloudflare then gives a link like `https://researchdesk.pages.dev`.
Users open the link, create an account, wait for your approval, sign in,
search a company, apply valuation selection, generate the report.

Pages Functions: `functions/api/[[path]].js` wraps `src/worker.js`, so one
Pages deploy serves site and API together. D1 binding name must be `DB`.
In Cloudflare dashboard: Workers and Pages, Create, Pages, Connect to Git,
select the GitHub repo, build command empty, output directory `public`,
then add D1 binding DB and secret OWNER_SETUP_CODE in Settings.
Every push to main then auto-deploys. For an existing deployment, run
`migrations/0002_saved_reports.sql`, `migrations/0003_annual_report_cache.sql`
and `migrations/0004_india_company_cache.sql`
against the remote D1 database before or with the code deploy. The Worker also
creates both tables if they are missing, so nothing breaks if code lands first.
India majors load instantly from pre-parsed static data (`src/india-static.js`):
annual-report statements for the 49 embedded companies are parsed offline and
shipped with the Worker, cross-checked against the vendor summary snapshot, so
no PDF is downloaded or parsed at request time and only the live price is
fetched (800ms cap, snapshot price as labelled fallback).

## Years roll forward automatically
No year is hardcoded anywhere: the latest actual year in the UI, report and
PPT is always the last year of the loaded history.
- US: financials are fetched live from SEC EDGAR on every load, so a new
  10-K/20-F/40-F enters the history as soon as its XBRL facts publish. Each
  load compares the latest annual filing in EDGAR submissions with the
  latest period in the financials and flags visibly if a newer filing
  exists that the facts do not yet show. The ticker list refreshes daily.
- India: annual reports for the year ending 31 March are due by 1 October.
  Once a newer year is due (or the static snapshot is over six months
  old), loading a major queues a background BSE discovery and parse,
  throttled to one attempt a day per company; the parsed new year is
  cached in D1 and merged on the next load, extending the year axis even
  if the vendor summary has not rolled forward yet. Non-embedded
  companies re-check the same way when their cached report falls behind
  the due year. Freshness status (current, update due, stale, newer
  filing available) travels in `dataQuality.freshness` and is shown in
  the UI, report appendix and PPT appendix.
- Weekly cron (recommended): Pages cannot run cron triggers, so deploy
  the same Worker separately with `wrangler.cron.toml` (paste the same D1
  database_id first): `npx wrangler deploy --config wrangler.cron.toml`.
  It refreshes a rotating slice of stale majors and cached companies
  every Monday, so new annual reports are picked up even if nobody
  loads the company. Without the cron Worker, the on-load background
  refresh still updates every company that gets opened.
- Static snapshot refresh (optional, yearly): regenerate
  `src/india-static.js` with `node scripts/build-india-static.mjs` after
  adding the new BSE filing names to `INDIA_ANNUAL_REPORTS` in
  `src/worker.js`; the generator warns when the embedded index falls
  behind the due year and never reuses an entry whose latest report is
  older than the index. The live D1 refresh above does not depend on it. Companies
outside the embedded index (for example SUZLON) return the labelled vendor
summary first inside a 1.9 second response budget: the Yahoo crumb is cached
in the isolate and warmed during search, quoteSummary races two hosts, and
the vendor summary is cached in memory and D1 `india_company_cache` (24h
fresh, stale fallback if Yahoo is slow, live price always fetched with a
short cap). The annual-report discovery and PDF parse run only in the
background after the vendor response and cache into D1 for the next load,
which then merges the annual-report figures instantly.

## Local test
```bash
npm test
npx wrangler pages dev public --d1 DB=researchdesk
```

## Limits, honest
- India majors use pre-parsed BSE annual reports plus a vendor snapshot;
  other Indian listings use the vendor summary with live annual-report
  parsing where possible. A licensed India feed is still needed before
  charging (vendor terms are personal-use).
- Peer multiples are not connected. Multiples use the company's own current
  multiple with a disclosed quality haircut; replace with sourced peers.
  Consensus is not shown, no licensed feed connected.
- Email notification for new users needs an email service. In-app pending
  badge is the notification.
- Selling ratings in India needs SEBI research analyst registration check.
  Tool provider positioning: client analyst signs off and owns the rating.
