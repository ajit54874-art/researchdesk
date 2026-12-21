# ResearchDesk, Cloudflare deployable

Standalone version of ResearchDesk for boutique research firms and RIAs.
Cloudflare Pages serves `public/`, the Worker in `src/worker.js` serves `/api/*`,
D1 stores users, sessions and each user's saved reports. No invented financial
data: US financials come live from SEC EDGAR XBRL, price from a labelled delayed
quote source.

## What it does
- Login, first account is admin with owner setup code, later sign-ups are
  Pending until admin approves. Admin header badge shows pending count,
  Users panel approves, suspends, rejects, removes.
- Fresh landing, ResearchDesk header, search any US company, exact name in
  the box and dropdown closes on select.
- Backend sourced financials, tap a number for source popup with link that
  opens the SEC filing in a new window.
- Valuation selector, best fit recommended by industry, Apply selection
  locks exactly the ticks, weights must total 100%, 1 to 10 year horizon.
- Evidence based assumptions from company history, deterministic model code.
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
`migrations/0002_saved_reports.sql` against the remote D1 database before or
with the code deploy. The Worker also creates the table if it is missing, so
the library does not break if code lands first.

## Local test
```bash
npm test
npx wrangler pages dev public --d1 DB=researchdesk
```

## Limits, honest
- US companies only. India needs licensed data or PDF upload extraction.
- Peer multiples are analyst starting points, replace with sourced peers.
  Consensus is not shown, no licensed feed connected.
- Email notification for new users needs an email service. In-app pending
  badge is the notification.
- Selling ratings in India needs SEBI research analyst registration check.
  Tool provider positioning: client analyst signs off and owns the rating.
