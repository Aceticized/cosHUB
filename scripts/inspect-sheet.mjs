import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JWT } from 'google-auth-library';

const SHEET_ID = '1s_V6RaGPET6m5eiwg9m7LyUAjZO1tlqkTVS4Bmcn5cw';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const credentials = JSON.parse(fs.readFileSync(path.resolve(ROOT, process.argv[2]), 'utf8'));

const client = new JWT({
  email: credentials.client_email,
  key: credentials.private_key.replace(/\\n/g, '\n'),
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const { token } = await client.getAccessToken();

async function api(url) {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${response.status}: ${body?.error?.message ?? 'request failed'}`);
  }
  return body;
}

const meta = await api(
  `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}?fields=spreadsheetId,properties.title,sheets.properties`,
);
console.log('SPREADSHEET:', meta.spreadsheetId, '|', meta.properties?.title);
for (const sheet of meta.sheets ?? []) {
  const props = sheet.properties;
  console.log('\nSHEET:', JSON.stringify(props.title), 'grid', props.gridProperties?.rowCount, 'x', props.gridProperties?.columnCount);
  const range = encodeURIComponent(`'${props.title.replace(/'/g, "''")}'!A1:Z8`);
  try {
    const values = await api(
      `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/${range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`,
    );
    console.log('VALUES:', JSON.stringify(values.values ?? [], null, 2).slice(0, 4000));
  } catch (error) {
    console.log('VALUES ERROR:', error.message);
  }
}
