import fs from 'node:fs';
import path from 'node:path';
import { JWT } from 'google-auth-library';
import { config, ROOT } from './config.js';
import { buildSchema, mapEntry, normalizeHeader, parseTags } from './mapping.js';

const LOCAL_STORE_PATH = path.join(ROOT, '.data', 'local-entries.json');
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

let cache = { at: 0, data: null };
let inflight = null;
let jwtClient = null;

class StoreError extends Error {
  constructor(message, statusCode = 502) {
    super(message);
    this.name = 'StoreError';
    this.statusCode = statusCode;
  }
}

function credentialsEmail() {
  return config.sheet.credentials?.client_email ?? '';
}

function readLocalFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new StoreError(`Could not read ${path.basename(filePath)}: ${error.message}`);
  }
}

function readLocalAdditions() {
  const parsed = readLocalFile(LOCAL_STORE_PATH);
  const rows = parsed?.rows;
  return Array.isArray(rows) ? rows.filter((row) => row && typeof row === 'object') : [];
}

function writeLocalAdditions(rows) {
  fs.mkdirSync(path.dirname(LOCAL_STORE_PATH), { recursive: true });
  fs.writeFileSync(
    LOCAL_STORE_PATH,
    `${JSON.stringify({ updatedAt: new Date().toISOString(), rows }, null, 2)}\n`,
    'utf8',
  );
}

async function loadDemoDataset() {
  const demoPath = path.resolve(ROOT, config.demoFile);
  const demo = readLocalFile(demoPath);
  if (!demo || !Array.isArray(demo.headers) || !Array.isArray(demo.rows)) {
    throw new StoreError(`Demo data is missing or malformed at ${config.demoFile}.`, 500);
  }

  const additions = readLocalAdditions();
  const rows = [
    ...demo.rows,
    ...additions.map((addition) => demo.headers.map((header) => addition[header] ?? '')),
  ];

  return buildDataset({
    source: 'demo',
    sheetName: demo.sheetName || 'Demo scholarships',
    headers: demo.headers,
    rows,
    warnings: [],
  });
}

function studentKey(name) {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function awardKey(name) {
  return studentKey(name)
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/s$/, '');
}

/**
 * The Students tab is a list of Award | Registered Emails. Count unique
 * emails per award so the dashboard can show real sign-up interest.
 */
export function countSignups(values) {
  const counts = new Map();
  if (!Array.isArray(values) || values.length === 0) return counts;

  const headers = values[0] ?? [];
  const awardIndex = headers.findIndex((header) => {
    const normalized = normalizeHeader(header);
    return normalized.includes('award') || normalized.includes('scholarship') || normalized === 'name';
  });
  if (awardIndex === -1) return counts;

  const emailIndex = headers.findIndex((header) => normalizeHeader(header).includes('email'));
  const buckets = new Map();

  for (let index = 1; index < values.length; index += 1) {
    const row = values[index] ?? [];
    const key = studentKey(row[awardIndex]);
    if (!key) continue;
    if (!buckets.has(key)) buckets.set(key, new Set());

    if (emailIndex !== -1) {
      const raw = String(row[emailIndex] ?? '').trim();
      if (!raw) continue;
      for (const email of raw.split(/[,;\s]+/).filter(Boolean)) {
        buckets.get(key).add(email.toLowerCase());
      }
    } else {
      buckets.get(key).add(String(index));
    }
  }

  for (const [key, emails] of buckets) counts.set(key, emails.size);
  return counts;
}

function buildDataset({ source, sheetName, headers, rows, warnings = [], signupCounts = new Map() }) {
  const schema = buildSchema(headers, config.sheet.columns);
  const now = new Date();
  const entries = rows
    .map((row, index) => ({ row, rowNumber: index + 2 }))
    .filter(({ row }) => row.some((cell) => String(cell ?? '').trim() !== ''))
    .map(({ row, rowNumber }) => {
      const entry = mapEntry(schema, row, rowNumber, now);
      const signupCount = signupCounts.get(studentKey(entry.name));
      if (signupCount !== undefined) entry.signups = signupCount;
      return entry;
    });

  if (!schema.fields.name) {
    warnings.push('No name column was detected. Add a header like "Scholarship" or "Name".');
  }
  if (!schema.fields.deadline) {
    warnings.push('No deadline column was detected. Deadline statistics will stay empty.');
  }

  return {
    source,
    sheetName,
    headers: schema.headers,
    schema,
    entries,
    warnings,
    lastUpdated: new Date().toISOString(),
  };
}

async function getJwtClient() {
  if (jwtClient) return jwtClient;
  if (!config.sheet.configured) {
    throw new StoreError('Google Sheets is not configured.', 503);
  }

  jwtClient = new JWT({
    email: config.sheet.credentials.client_email,
    key: String(config.sheet.credentials.private_key).replace(/\\n/g, '\n'),
    scopes: [SHEETS_SCOPE],
  });
  return jwtClient;
}

async function getAccessToken() {
  const client = await getJwtClient();
  const { token } = await client.getAccessToken();
  if (!token) throw new StoreError('Google authentication did not return an access token.');
  return token;
}

async function sheetsFetch(url, options = {}) {
  const token = await getAccessToken();
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
    signal: AbortSignal.timeout(20_000),
  });

  if (!response.ok) {
    let detail = '';
    try {
      const payload = await response.json();
      detail = payload?.error?.message ?? '';
    } catch {
      detail = await response.text().catch(() => '');
    }

    const base = `Google Sheets request failed (${response.status}).`;
    const hints = [];
    if (response.status === 403) {
      hints.push(
        `Share the spreadsheet with the service account (${credentialsEmail() || 'see credentials'}) as an Editor.`,
      );
    }
    if (response.status === 404) {
      hints.push('Check SHEET_ID and SHEET_NAME — the spreadsheet or tab was not found.');
    }
    throw new StoreError([base, detail, ...hints].filter(Boolean).join(' '));
  }

  return response.json();
}

async function loadStudentCounts(base) {
  if (!config.sheet.studentsName || !config.sheet.studentsRange) {
    return { counts: new Map(), warning: '' };
  }

  try {
    const range = encodeURIComponent(config.sheet.studentsRange);
    const payload = await sheetsFetch(
      `${base}/values/${range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`,
    );
    return { counts: countSignups(payload.values ?? []), warning: '' };
  } catch (error) {
    console.warn(`[store] Students tab unavailable: ${error.message}`);
    return {
      counts: new Map(),
      warning: `The "${config.sheet.studentsName}" tab could not be read. Sign-ups will show 0.`,
    };
  }
}

async function loadGoogleDataset() {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.sheet.id)}`;
  const range = encodeURIComponent(config.sheet.range);
  const [payload, studentData] = await Promise.all([
    sheetsFetch(`${base}/values/${range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`),
    loadStudentCounts(base),
  ]);

  const values = Array.isArray(payload.values) ? payload.values : [];
  if (values.length === 0) {
    throw new StoreError(
      `The range "${config.sheet.range}" is empty. Add a header row to the sheet.`,
      502,
    );
  }

  const [headers, ...rows] = values;
  const warnings = studentData.warning ? [studentData.warning] : [];
  return buildDataset({
    source: 'sheets',
    sheetName: config.sheet.name || 'Scholarships',
    headers,
    rows,
    warnings,
    signupCounts: studentData.counts,
  });
}

async function loadDataset() {
  return config.sheet.configured ? loadGoogleDataset() : loadDemoDataset();
}

export async function getDataset({ force = false } = {}) {
  const age = Date.now() - cache.at;
  if (!force && cache.data && age < config.cacheTtlMs) return cache.data;
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const data = await loadDataset();
      cache = { at: Date.now(), data };
      return data;
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

export function invalidateCache() {
  cache = { at: 0, data: null };
}

/**
 * Adapt a discovery result to whatever columns the sheet actually has.
 * For example, the cosHUB sheet stores a category in Tags and has no URL
 * column, so the link is appended to Description instead.
 */
function prepareFields(dataset, fields) {
  const prepared = { ...fields };
  const { schema } = dataset;

  if (schema.fields.tags && !schema.fields.category && prepared.category) {
    const tags = prepared.tags ? parseTags(prepared.tags) : [];
    const category = String(prepared.category).trim();
    if (category && !tags.some((tag) => tag.toLowerCase() === category.toLowerCase())) {
      tags.unshift(category);
    }
    prepared.tags = tags.join('; ');
    delete prepared.category;
  }

  if (schema.fields.description && !schema.fields.url && prepared.url) {
    const description = String(prepared.description ?? '').trim();
    if (!description.includes(prepared.url)) {
      prepared.description = [description, `Apply: ${prepared.url}`].filter(Boolean).join(' ');
    }
  }

  return prepared;
}

function fieldsToRow(dataset, fields) {
  const { schema, headers } = dataset;
  const row = headers.map(() => '');
  for (const [field, header] of Object.entries(schema.fields)) {
    if (!Object.hasOwn(fields, field)) continue;
    const index = headers.indexOf(header);
    if (index !== -1) row[index] = fields[field] ?? '';
  }
  return row;
}

async function appendLocalEntry(fields) {
  const dataset = await getDataset();
  const duplicate = dataset.entries.find(
    (entry) => awardKey(entry.name) === awardKey(fields.name),
  );
  if (duplicate) {
    throw new StoreError('That scholarship is already in the database.', 409);
  }
  const prepared = prepareFields(dataset, fields);
  const addition = {};
  for (const [field, header] of Object.entries(dataset.schema.fields)) {
    if (Object.hasOwn(prepared, field)) addition[header] = prepared[field] ?? '';
  }

  if (dataset.schema.fields.id && !addition[dataset.schema.fields.id]) {
    addition[dataset.schema.fields.id] = `LOCAL-${Date.now().toString(36).toUpperCase()}`;
  }

  const additions = readLocalAdditions();
  additions.push(addition);
  writeLocalAdditions(additions);
  invalidateCache();

  return {
    entry: mapEntry(
      dataset.schema,
      dataset.headers.map((header) => addition[header] ?? ''),
      dataset.entries.length + 2,
    ),
    source: 'demo',
  };
}

async function appendGoogleEntry(fields) {
  const dataset = await getDataset();
  if (!dataset.schema.fields.name) {
    throw new StoreError('Cannot add an entry: the sheet has no recognizable name column.', 422);
  }

  const duplicate = dataset.entries.find(
    (entry) => awardKey(entry.name) === awardKey(fields.name),
  );
  if (duplicate) {
    throw new StoreError('That scholarship is already in the database.', 409);
  }

  const prepared = prepareFields(dataset, fields);
  const row = fieldsToRow(dataset, prepared);
  if (dataset.schema.fields.id) {
    const idIndex = dataset.headers.indexOf(dataset.schema.fields.id);
    if (idIndex !== -1 && !row[idIndex]) {
      row[idIndex] = `SCH-${Date.now().toString(36).toUpperCase()}`;
    }
  }

  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.sheet.id)}`;
  const range = encodeURIComponent(config.sheet.appendRange);
  await sheetsFetch(
    `${base}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values: [row] }) },
  );

  invalidateCache();
  const rowNumber = dataset.entries.length + 2;
  return {
    entry: mapEntry(dataset.schema, row, rowNumber),
    source: 'sheets',
  };
}

function columnLetter(index) {
  let value = index + 1;
  let letters = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}

const FIELD_TO_SCHEMA = {
  name: 'name',
  award: 'award',
  opens: 'opens',
  deadline: 'deadline',
  description: 'description',
  tags: 'tags',
  url: 'url',
};

async function getSheetIds() {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.sheet.id)}`;
  const payload = await sheetsFetch(`${base}?fields=sheets.properties(sheetId,title)`);
  const ids = {};
  for (const sheet of payload.sheets ?? []) {
    ids[sheet.properties.title] = sheet.properties.sheetId;
  }
  return ids;
}

export async function getAwardEntry({ name, rowNumber } = {}) {
  const dataset = await getDataset();
  let entry = null;

  if (rowNumber !== undefined && rowNumber !== null) {
    entry = dataset.entries.find((candidate) => candidate.rowNumber === Number(rowNumber)) ?? null;
    if (entry && name && studentKey(entry.name) !== studentKey(name)) entry = null;
  }
  if (!entry && name) {
    entry = dataset.entries.find((candidate) => studentKey(candidate.name) === studentKey(name)) ?? null;
  }
  if (!entry) {
    throw new StoreError('Award not found. Refresh the sheet and try again.', 404);
  }

  return { dataset, entry };
}

async function readStudentRows() {
  if (!config.sheet.studentsRange) return null;
  try {
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.sheet.id)}`;
    const range = encodeURIComponent(config.sheet.studentsRange);
    const payload = await sheetsFetch(
      `${base}/values/${range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`,
    );
    return payload.values ?? [];
  } catch {
    return null;
  }
}

export async function updateAwardFields(target, fields = {}) {
  const { dataset, entry } = await getAwardEntry(target);
  const { schema, headers } = dataset;
  const prepared = prepareFields(dataset, fields);
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.sheet.id)}`;
  const updates = [];
  const newName = Object.hasOwn(prepared, 'name') ? String(prepared.name ?? '').trim() : entry.name;

  if (newName && newName !== entry.name) {
    const duplicate = dataset.entries.find(
      (candidate) => candidate.id !== entry.id && studentKey(candidate.name) === studentKey(newName),
    );
    if (duplicate) {
      throw new StoreError('Another award already uses that name.', 409);
    }
  }

  for (const [field, schemaKey] of Object.entries(FIELD_TO_SCHEMA)) {
    if (!Object.hasOwn(prepared, field)) continue;
    const header = schema.fields[schemaKey];
    if (!header) continue;
    const index = headers.indexOf(header);
    if (index === -1) continue;
    updates.push({
      range: `'${config.sheet.name.replace(/'/g, "''")}'!${columnLetter(index)}${entry.rowNumber}`,
      values: [[String(prepared[field] ?? '')]],
    });
  }

  if (updates.length === 0) {
    return entry;
  }

  if (newName && newName !== entry.name && config.sheet.studentsRange) {
    const studentRows = await readStudentRows();
    if (studentRows && studentRows.length > 1) {
      const studentHeaders = studentRows[0] ?? [];
      const awardIndex = studentHeaders.findIndex((header) => {
        const normalized = normalizeHeader(header);
        return normalized.includes('award') || normalized.includes('scholarship') || normalized === 'name';
      });
      if (awardIndex !== -1) {
        studentRows.slice(1).forEach((row, index) => {
          if (studentKey(row[awardIndex]) === studentKey(entry.name)) {
            updates.push({
              range: `'${config.sheet.studentsName.replace(/'/g, "''")}'!${columnLetter(awardIndex)}${index + 2}`,
              values: [[newName]],
            });
          }
        });
      }
    }
  }

  await sheetsFetch(`${base}/values:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: updates }),
  });
  invalidateCache();

  const refreshed = await getDataset({ force: true });
  return (
    refreshed.entries.find((candidate) => candidate.rowNumber === entry.rowNumber) ??
    refreshed.entries.find((candidate) => studentKey(candidate.name) === studentKey(newName)) ??
    entry
  );
}

export async function deleteAward(target) {
  const { entry } = await getAwardEntry(target);
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.sheet.id)}`;
  const ids = await getSheetIds();
  const awardsTitle = config.sheet.name || Object.keys(ids)[0];
  const awardsSheetId = ids[awardsTitle];
  if (awardsSheetId === undefined) {
    throw new StoreError(`The "${awardsTitle}" tab was not found.`, 404);
  }

  const requests = [
    {
      deleteDimension: {
        range: {
          sheetId: awardsSheetId,
          dimension: 'ROWS',
          startIndex: entry.rowNumber - 1,
          endIndex: entry.rowNumber,
        },
      },
    },
  ];

  const studentsSheetId = config.sheet.studentsName ? ids[config.sheet.studentsName] : undefined;
  if (studentsSheetId !== undefined) {
    const studentRows = await readStudentRows();
    if (studentRows && studentRows.length > 1) {
      const studentHeaders = studentRows[0] ?? [];
      const awardIndex = studentHeaders.findIndex((header) => {
        const normalized = normalizeHeader(header);
        return normalized.includes('award') || normalized.includes('scholarship') || normalized === 'name';
      });
      if (awardIndex !== -1) {
        const matches = [];
        studentRows.slice(1).forEach((row, index) => {
          if (studentKey(row[awardIndex]) === studentKey(entry.name)) matches.push(index + 1);
        });
        for (const rowIndex of matches.sort((a, b) => b - a)) {
          requests.push({
            deleteDimension: {
              range: {
                sheetId: studentsSheetId,
                dimension: 'ROWS',
                startIndex: rowIndex,
                endIndex: rowIndex + 1,
              },
            },
          });
        }
      }
    }
  }

  await sheetsFetch(`${base}:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({ requests }),
  });
  invalidateCache();
  return { deleted: true, name: entry.name };
}

export async function appendEntry(fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new StoreError('Expected an object of scholarship fields.', 400);
  }
  return config.sheet.configured ? appendGoogleEntry(fields) : appendLocalEntry(fields);
}

export function getSourceInfo() {
  return {
    mode: config.sheet.configured ? 'sheets' : 'demo',
    sheetId: config.sheet.configured ? config.sheet.id : null,
    sheetName: config.sheet.name,
    studentsSheetName: config.sheet.configured ? config.sheet.studentsName : null,
    serviceAccountEmail: config.sheet.configured ? credentialsEmail() : null,
    cacheSeconds: Math.round(config.cacheTtlMs / 1000),
  };
}

export { StoreError };
