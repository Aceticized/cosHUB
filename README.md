# cosHUB
<img width="1226" height="686" alt="image" src="https://github.com/user-attachments/assets/764f7430-1ea9-442f-9f2d-b29e4c2e1b42" />

Scholarship database and discovery dashboard for a high school counseling team.
It reads a Google Sheet through a service account, surfaces live statistics, and
can research current scholarships with Tavily and an LLM before appending them
back to the sheet.

![palette](https://img.shields.io/badge/palette-%2369C4B3_%E2%86%92_%23338475-338475)
![outlines](https://img.shields.io/badge/panels-%23E2F4F0-E2F4F0)

## What it does

- **Entries panel** — searchable, filterable, sortable view of every row in the
  spreadsheet, with a detail drawer containing the raw sheet columns. The type
  filter includes an **Old Scona picks** view driven by row tags.
- **Bulk detail refresh** — tick one or many rows (or **Select all**), then
  **Update details** to research current deadlines, open dates, money, and
  descriptions with Tavily + Google Gemma and write the changes back to the sheet.
- **Right-click actions** — right-click any row to edit it manually or delete it.
  Deleting also removes matching sign-up rows from the Students tab.
- **Stats panel** — total aid, deadlines this month, next six months, sign-ups by
  type, most popular scholarships, and largest awards.
- **Discovery panel** — a third, full-width panel that searches live databases
  with Tavily and returns structured results with **Add to database** buttons.
  Gemma is tried first with `thinkingLevel=MINIMAL`; if it still times out,
  Gemini Flash structures the results so the search still completes.
- **Quick discovery** — the original Tavily/OpenAI discovery modal remains as a
  secondary search path.
- **Demo mode** — runs with realistic sample data until Google credentials are
  supplied, so the UI is useful immediately.

## Quick start

```bash
npm install
npm start
```

Open <http://localhost:3000>.

If `.env` is configured with a sheet, the app reads it live. Without
credentials it falls back to **demo mode** with 35 sample scholarships; search,
filters, sorting, the detail drawer, stats, and "add to sheet" all work there,
and additions are stored locally in `.data/local-entries.json`.

The current `.env` points at the **Scholarship Database** sheet:

- `Awards` — Scholarship | Money | AppsOpen | AppsDeadline | Description | Tags | Link
- `Students` — Award | Registered Emails (sign-ups are counted from here)

The **Link** column is the canonical application URL. Descriptions are kept
clean; the dashboard uses the Link cell directly. Older descriptions that still
contain `Apply: https://…` are supported as a fallback.

### Port already in use

If `npm start` reports `EADDRINUSE`, another process is already listening on
port 3000 — often a previous `npm start` window. Stop it, or choose another port:

```powershell
$env:PORT=3001
npm start
```

or add `PORT=3001` to `.env`. To find the process on Windows:

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen |
  Select-Object OwningProcess
Stop-Process -Id <PID>
```

## Connect your Google Sheet

1. In Google Cloud, create a project and enable the **Google Sheets API**.
2. Create a **service account**, then create a JSON key for it.
3. Save the key as `service-account.json` in the project root (or point
   `GOOGLE_SERVICE_ACCOUNT_FILE` at it).
4. Create the spreadsheet (or open the existing one) and click **Share**.
   Share it with the service account's `client_email` as **Editor**.
5. Copy `.env.example` to `.env` and set:

```dotenv
SHEET_ID=1AbC...your-spreadsheet-id
SHEET_NAME=Awards
STUDENTS_SHEET_NAME=Students
```

6. Restart `npm start`. The top bar switches from **Demo data** to
   **Sheets live**.

Useful options:

| Variable | Purpose |
| --- | --- |
| `SHEET_RANGE` | Read range, defaults to `'Awards'!A1:ZZ2000`. |
| `SHEET_APPEND_RANGE` | Append target, defaults to the sheet tab. |
| `STUDENTS_SHEET_NAME` | Tab with Award + Registered Emails sign-ups. |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Inline JSON or base64 instead of a file. |
| `SHEET_COLUMNS` | JSON overrides for column detection. |
| `CACHE_TTL_SECONDS` | How long sheet reads are cached (default 60). |

### Seeding the awards list

`data/edmonton-awards.json` holds the seeded Edmonton / Old Scona award list
(47 entries, including top Canadian, US, and UK university awards plus research,
writing, and debate programs). Edit that file, then upsert it into the `Awards`
tab:

```bash
npm run seed:awards          # writes changes
npm run seed:awards -- --dry-run
```

The script matches rows by scholarship name, so rerunning it updates existing
entries instead of duplicating them. Each description ends with the official
apply link, which the app extracts for the "Open application" button.

The seed list was researched from official provider pages (Alberta Student Aid,
UAlberta, UCalgary, MacEwan, NAIT, Concordia, King's, EPSB, Edmonton Community
Foundation, and the awarding organizations themselves). It intentionally does
not copy ScholarAB's database, which its terms prohibit; links point students to
the awarding body's own page.

### Column detection

Headers are matched automatically against common aliases. Recognized fields:
name, sponsor, category/type, award, application-open date, deadline, status,
sign-ups, URL, description, eligibility, tags, and ID. Tags are split on
commas/semicolons; the first tag becomes the dashboard category. Everything else
is still shown in the detail drawer under "Spreadsheet row".

If your headers are unusual, map them explicitly:

```dotenv
SHEET_COLUMNS={"name":"Award Name","award":"Total $","deadline":"Applications Close","signups":"Student Interest"}
```

Deadlines accept `YYYY-MM-DD`, `M/D/YYYY`, `Month D, YYYY`, and `D Month YYYY`.

## Bulk updating details

Add a Google AI Studio key for Gemma:

```dotenv
GEMMA_API_KEY=
GEMMA_MODEL=gemma-4-26b-a4b-it
GEMMA_THINKING_LEVEL=MINIMAL
```

`GEMMA_THINKING_LEVEL=MINIMAL` skips Gemma 4's hidden reasoning pass. The JSON
comes back with the same schema in roughly 3-4 seconds instead of 30+ seconds.
Set it to `OFF` to send no `thinkingConfig`, or to another level if your model
supports one; the request automatically retries without it on a 400.

In the dashboard, tick the awards you want to refresh (or use **Select all**).
The **Update details** bar appears when at least one row is selected. Each
selected award goes through:

1. A Tavily search for the official page and current cycle.
2. A Gemma extraction pass that returns money, applications-open date, deadline,
   description, and official URL.
3. A validated write to the corresponding `Awards` row.

Entries with no verifiable change are left alone. Updates run three at a time,
and the progress/failure count appears in the selection bar. Selecting more than
ten rows asks for confirmation because the run can take several minutes and uses
API quota.

Gemma's prompt prefers the awarding body's own page and, when a school
nomination deadline is earlier than the final application deadline, stores the
earliest date the student must act on.

## Discovery setup

Both integrations are optional and independent.

### Tavily

```dotenv
TAVILY_API_KEY=tvly-...
```

Tavily returns live web results. Without an LLM, results appear as raw web
entries you can still append.

### LLM extraction

Any OpenAI-compatible chat-completions endpoint works:

```dotenv
LLM_API_KEY=sk-...
LLM_BASE_URL=https://api.openai.com/v1
LLM_MODEL=gpt-4o-mini
```

Tavily sources are passed to the model, which extracts verified scholarship
fields. If the model itself has web search (for example OpenAI search models),
set:

```dotenv
LLM_WEB_SEARCH=true
```

and Tavily becomes optional.

Discovery limits: 8 requests/minute per IP and up to 8 results by default
(`DISCOVERY_RATE_LIMIT`, `DISCOVERY_MAX_RESULTS`).

## Logo

The attached cosHUB wordmark is included at `public/logo.png` (transparent
background, trimmed). Replace that file to update the brand mark, or remove it
to show the inline `cosHUB` wordmark fallback. `logo.svg`, `logo.webp`, and
`logo.jpg` are also picked up if present.

## API

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/api/status` | Source, schema detection, integration state. |
| `GET` | `/api/entries` | Normalized entries plus raw row data. |
| `GET` | `/api/stats` | Aggregates for the stats panel. |
| `POST` | `/api/refresh` | Bust the sheet cache and re-read. |
| `POST` | `/api/discover` | `{ query, useLlm }` → quick research modal. |
| `POST` | `/api/discover/gemma` | `{ query }` → bottom-panel Tavily + AI search. |
| `POST` | `/api/entries` | `{ fields }` → append a row to the sheet. |
| `POST` | `/api/awards/update` | `{ name, rowNumber }` → Tavily + Gemma refresh. |
| `POST` | `/api/awards/edit` | `{ name, rowNumber, fields }` → manual edit. |
| `POST` | `/api/awards/delete` | `{ name, rowNumber }` → delete the row. |

## Design

- Full-bleed gradient `#69C4B3 → #338475`.
- Panels outlined in `#E2F4F0`, **0 px border radius** everywhere.
- Space Grotesk for UI, IBM Plex Mono for numbers and labels.
- Dark translucent panel surfaces keep the cream logo and thin outlines legible.

## Project structure

```
server/
  index.js      Express app, API routes, security headers
  config.js     Environment + credentials loading
  store.js      Google Sheets / demo storage, cache, append, edit, delete, sign-ups
  mapping.js    Header detection, amount/date parsing, tags, row normalization
  stats.js      Aggregates for the overview panel
  discover.js   Tavily + LLM research pipeline
  updater.js    Tavily + Gemma detail refresh + discovery pipeline
apps-script/
  deadline-reminders.gs  Daily 10 AM deadline email trigger
  form-registration.gs   Google Form → Students registration
  appsscript.json        Project timezone (America/Edmonton)
public/
  index.html    Two-panel dashboard
  styles.css    Sharp-edged visual system
  app.js        Rendering and interactions
data/
  demo-sheet.json      Fallback demo data
  edmonton-awards.json Seeded Edmonton / Old Scona awards
scripts/
  populate-awards.mjs  Upserts the JSON list into the Awards tab
  inspect-sheet.mjs    Prints sheet tabs and headers
  research.mjs         Tavily search helper
  build-compiled.mjs   Bundles the local app into compiled/
test/
```

## Local compiled app

`npm run build:compiled` creates `compiled/`, a portable local build:

- `server/index.cjs` — the server and all dependencies bundled into one file
- `public/` and `data/` — dashboard assets (including the local Lexend font) and fallback data
- `.env` and the Google service account file — local credentials
- `node.exe` — the bundled Node runtime, so the target PC needs no install
- `Start cosHUB.cmd` — one-click launcher

Double-click **Start cosHUB.cmd**. It:

- Binds only to `127.0.0.1`, so other devices on the network cannot connect.
- Opens your default browser at `http://127.0.0.1:3000`.
- Tries the next port if 3000 is already in use.
- Stops when you close the console window.

The folder is self-contained for 64-bit Windows 10/11: `node.exe` is included, so
no Node.js installation or build step is needed on the target PC. Rebuilding the
folder requires Node.js 20 or newer on the machine doing the build. `compiled/`
is gitignored because it contains the `.env` keys and service account file.
Stop the compiled app before rebuilding, since Windows locks
`server/index.cjs` while it runs.

## Deadline reminder emails

`apps-script/deadline-reminders.gs` is a bound Google Apps Script that emails
students when an award they registered for is exactly **30, 14, 7, 3, or 1 day**
from its deadline. It reads the Link column, sends one email per student per
award, logs successful sends in `Reminder Log`, and installs a daily trigger for
10:00 America/Edmonton.

Setup:

1. Open the spreadsheet → **Extensions → Apps Script**.
2. Paste `deadline-reminders.gs`.
3. **Project Settings → Time zone → America/Edmonton** (or use
   `apps-script/appsscript.json`).
4. Run `setupDailyReminderTrigger()` once and authorize Gmail.
5. Optional: run `previewDeadlineReminders()` for a dry run.

## Form registration

`apps-script/form-registration.gs` is a spreadsheet-bound script that binds to
the existing **cosHub Email Notification Registration** form and keeps the
`Students` tab in sync on every submission. The form ID is already set in
`REGISTRATION_CONFIG.formId`.

Questions:

1. What is your school email? (must end in `@share.epsb.ca`)
2. What scholarships would you like to apply for? (comma-separated)
3. What scholarships would you like to unsubscribe from? (comma-separated)

On submit it:

- Rejects any address that does not end in `@share.epsb.ca`.
- Matches each name to the `Awards` tab and adds the email to that award's
  `Students` row.
- Creates the `Students` row with the canonical `Awards` name when the award has
  no row yet.
- Removes the email for unsubscribe requests.
- Logs every action, rejected email, ambiguous match, and unmatched name in
  `Registration Log`.

Setup:

1. Open the spreadsheet → **Extensions → Apps Script**.
2. Paste `form-registration.gs`.
3. Run `setupRegistrationForm()` once and authorize Forms, Sheets, and triggers.

Setup does not create or rename questions. It finds the existing questions by
keyword (`school email`, `apply for`, `unsubscribe`), adds the
`@share.epsb.ca` validation to the email question, and installs the submit
trigger on that form. If you replace the form later, update
`REGISTRATION_CONFIG.formId` and run setup again.

Both Apps Script files can live in the same spreadsheet-bound project; their
configuration names and helpers are distinct.

Matching is not word-for-word: case, punctuation, extra spaces, `&` vs `and`, and
words like “Scholarship”, “Award”, “Bursary”, “Grant”, and “Program” are ignored.
Partial names, acronyms, singular/plural forms, and small typos match
(“Schulich Scholarship” → “Schulich Leader Scholarship”, “UBC” → “UBC Centennial
Scholars Entrance Award”, “Waterloo President” → “University of Waterloo
President's Scholarship of Distinction”). Ambiguous or very different names are
not guessed; they are logged for manual review.

## Tests

```bash
npm test
```

Covers column detection, amount/date parsing, open-date status, tag/URL
extraction, Gemma result merging, separate Link-column writes, sign-up counting,
form name matching and email filtering, demo data integrity, and the statistics
calculations.
