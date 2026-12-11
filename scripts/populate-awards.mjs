import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JWT } from 'google-auth-library';
import { extractUrl } from '../server/mapping.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPREADSHEET_ID = process.env.SHEET_ID;
const SHEET_NAME = process.env.SHEET_NAME || 'Awards';
const KEY_PATH = process.env.GOOGLE_SERVICE_ACCOUNT_FILE || 'service-account.json';
const DRY_RUN = process.argv.includes('--dry-run');

if (!SPREADSHEET_ID) {
  console.error('SHEET_ID is missing from .env');
  process.exit(1);
}

const credentialsPath = path.isAbsolute(KEY_PATH) ? KEY_PATH : path.join(ROOT, KEY_PATH);
const credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
const awards = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/edmonton-awards.json'), 'utf8'));

const client = new JWT({
  email: credentials.client_email,
  key: String(credentials.private_key).replace(/\\n/g, '\n'),
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const { token } = await client.getAccessToken();

const base = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}`;
const quotedSheet = `'${SHEET_NAME.replace(/'/g, "''")}'`;

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${response.status}: ${body?.error?.message ?? 'request failed'}`);
  }
  return body;
}

function normalize(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

const expectedHeaders = ['Scholarship', 'Money', 'AppsOpen', 'AppsDeadline', 'Description', 'Tags', 'Link'];
const range = `${quotedSheet}!A1:G2000`;
const existing = await api(
  `${base}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`,
);
const values = existing.values ?? [];
const hasHeader = Boolean(values[0]?.some((cell) => String(cell ?? '').trim()));
const headers = hasHeader ? values[0] : expectedHeaders;
const dataRows = values.slice(1).filter((row) => row.some((cell) => String(cell ?? '').trim()));

const known = new Map([
  ['scholarship', 'name'],
  ['name', 'name'],
  ['money', 'money'],
  ['award', 'money'],
  ['award amount', 'money'],
  ['amount', 'money'],
  ['appsopen', 'appsOpen'],
  ['applications open', 'appsOpen'],
  ['appsdeadline', 'appsDeadline'],
  ['deadline', 'appsDeadline'],
  ['due date', 'appsDeadline'],
  ['description', 'description'],
  ['tags', 'tags'],
  ['link', 'url'],
  ['url', 'url'],
  ['apply link', 'url'],
]);

function cleanDescription(value) {
  return String(value ?? '')
    .replace(/\s*Apply:\s*https?:\/\/\S+/i, '')
    .trim();
}

function rowFor(entry) {
  return headers.map((header) => {
    const key = known.get(normalize(header));
    if (!key) return '';
    if (key === 'description') return cleanDescription(entry.description);
    if (key === 'url') return entry.url || extractUrl(entry.description) || '';
    return String(entry[key] ?? '');
  });
}

const nameColumn = headers.findIndex((header) => known.get(normalize(header)) === 'name');
if (nameColumn === -1) {
  throw new Error(`Cannot find a Scholarship column in ${SHEET_NAME}.`);
}

const existingIndex = new Map();
dataRows.forEach((row, index) => {
  const name = normalize(row[nameColumn]);
  if (name) existingIndex.set(name, index + 2);
});

const updates = [];
const newRows = [];
const seen = new Set();

for (const award of awards) {
  const key = normalize(award.name);
  if (!key) continue;
  if (seen.has(key)) {
    console.warn(`Duplicate award in data file: ${award.name}`);
    continue;
  }
  seen.add(key);

  const row = rowFor(award);
  if (existingIndex.has(key)) {
    const rowNumber = existingIndex.get(key);
    updates.push({ range: `${quotedSheet}!A${rowNumber}:G${rowNumber}`, values: [row] });
  } else {
    newRows.push(row);
  }
}

console.log(`Sheet: ${SHEET_NAME} (${SPREADSHEET_ID})`);
console.log(`Headers: ${headers.slice(0, 7).join(' | ')}`);
console.log(`Existing data rows: ${dataRows.length}`);
console.log(`Awards in file: ${awards.length}`);
console.log(`To update: ${updates.length}`);
console.log(`To append: ${newRows.length}`);

if (DRY_RUN) {
  console.log('Dry run - no changes written.');
} else {
  if (!hasHeader) {
    await api(
      `${base}/values/${encodeURIComponent(`${quotedSheet}!A1:G1`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        body: JSON.stringify({ values: [expectedHeaders] }),
      },
    );
  }

  if (updates.length > 0) {
    await api(`${base}/values:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: updates }),
    });
  }

  if (newRows.length > 0) {
    await api(
      `${base}/values/${encodeURIComponent(`${quotedSheet}!A1:G1`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values: newRows }),
      },
    );
  }

  const final = await api(`${base}/values/${encodeURIComponent(range)}?majorDimension=ROWS`);
  console.log(`Done. ${SHEET_NAME} now has ${Math.max(0, (final.values?.length ?? 1) - 1)} data rows.`);
}
