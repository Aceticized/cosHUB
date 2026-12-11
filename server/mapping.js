/**
 * Column detection + row normalization.
 *
 * The sheet schema is intentionally flexible: headers are matched against a
 * list of common aliases, and anything unmatched is preserved as a "raw" field
 * so the detail drawer can show every spreadsheet column without losing data.
 */

export const FIELD_DEFINITIONS = {
  id: { label: 'ID', aliases: ['id', 'entry id', 'scholarship id', 'row id'] },
  name: {
    label: 'Scholarship',
    aliases: ['scholarship', 'scholarship name', 'name', 'title', 'award name', 'opportunity'],
  },
  sponsor: {
    label: 'Sponsor',
    aliases: ['sponsor', 'organization', 'provider', 'funder', 'host', 'company'],
  },
  category: {
    label: 'Type',
    aliases: ['category', 'type', 'scholarship type', 'kind', 'track', 'focus', 'field'],
  },
  award: {
    label: 'Award',
    aliases: [
      'award',
      'award amount',
      'amount',
      'scholarship amount',
      'value',
      'award value',
      'prize',
      'prize amount',
      'money',
    ],
  },
  deadline: {
    label: 'Deadline',
    aliases: [
      'deadline',
      'due',
      'due date',
      'date due',
      'closing date',
      'close date',
      'application deadline',
      'applications close',
      'appsdeadline',
    ],
  },
  opens: {
    label: 'Applications Open',
    aliases: [
      'opens',
      'open date',
      'opening date',
      'application opens',
      'applications open',
      'apps open',
      'appsopen',
    ],
  },
  status: {
    label: 'Status',
    aliases: ['status', 'state', 'stage', 'application status', 'opportunity status'],
  },
  signups: {
    label: 'Sign-ups',
    aliases: [
      'signups',
      'sign ups',
      'sign-ups',
      'sign up count',
      'applicants',
      'applications',
      'applications received',
      'interest',
      'registrations',
      'views',
      'clicks',
    ],
  },
  url: {
    label: 'Link',
    aliases: ['url', 'link', 'website', 'site', 'application link', 'apply link', 'apply url'],
  },
  description: {
    label: 'Description',
    aliases: ['description', 'summary', 'notes', 'about', 'details', 'overview'],
  },
  eligibility: {
    label: 'Eligibility',
    aliases: ['eligibility', 'requirements', 'grade', 'grade level', 'who can apply'],
  },
  tags: {
    label: 'Tags',
    aliases: ['tags', 'tag', 'labels', 'keywords'],
  },
};

const FIELD_KEYS = Object.keys(FIELD_DEFINITIONS);

export function normalizeHeader(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function aliasScore(header, alias) {
  if (header === alias) return 3;
  if (header.startsWith(`${alias} `) || header.endsWith(` ${alias}`)) return 2;
  if (header.includes(alias)) return 1;
  return 0;
}

/**
 * Map a header row to normalized fields.
 * `overrides` is an optional { fieldKey: exactHeader } object.
 */
export function buildSchema(headers = [], overrides = {}) {
  const normalized = headers.map((header) => normalizeHeader(header));
  const fields = {};
  const fieldIndexes = {};
  const used = new Set();

  for (const key of FIELD_KEYS) {
    const override = overrides[key];
    if (!override) continue;
    const target = normalizeHeader(override);
    const index = normalized.findIndex(
      (header, i) => header === target && !used.has(i),
    );
    if (index !== -1) {
      fields[key] = headers[index];
      fieldIndexes[key] = index;
      used.add(index);
    }
  }

  for (const key of FIELD_KEYS) {
    if (fields[key]) continue;
    let best = { score: 0, index: -1 };
    for (let i = 0; i < normalized.length; i += 1) {
      if (!normalized[i] || used.has(i)) continue;
      for (const alias of FIELD_DEFINITIONS[key].aliases) {
        const score = aliasScore(normalized[i], normalizeHeader(alias));
        if (score > best.score) best = { score, index: i };
      }
    }
    if (best.index !== -1 && best.score >= 1) {
      fields[key] = headers[best.index];
      fieldIndexes[key] = best.index;
      used.add(best.index);
    }
  }

  const columns = headers.map((header, index) => {
    const key = FIELD_KEYS.find((field) => fieldIndexes[field] === index);
    return {
      header: String(header ?? ''),
      index,
      field: key ?? null,
      detected: Boolean(key),
    };
  });

  return {
    headers: headers.map((header) => String(header ?? '')),
    fields,
    columns,
    extras: columns.filter((column) => !column.field && column.header.trim()).map((column) => column.header),
  };
}

export function parseAmount(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;

  const text = String(value).replace(/,/g, '');
  const match = text.match(/(\d+(?:\.\d+)?)\s*(k|m|thousand|million)?/i);
  if (!match) return null;

  let amount = Number.parseFloat(match[1]);
  if (!Number.isFinite(amount)) return null;
  const suffix = (match[2] || '').toLowerCase();
  if (suffix === 'k' || suffix === 'thousand') amount *= 1_000;
  if (suffix === 'm' || suffix === 'million') amount *= 1_000_000;
  return Math.round(amount);
}

export function toNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number.parseInt(String(value ?? '').replace(/[^0-9-]/g, ''), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

const MONTHS = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function pad(value) {
  return String(value).padStart(2, '0');
}

function isoFromParts(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    return null;
  }
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return isoFromParts(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }

  const text = String(value).trim().replace(/\s+/g, ' ');
  if (!text) return null;

  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return isoFromParts(match[1], match[2], match[3]);

  match = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (match) {
    let year = Number(match[3]);
    if (year < 100) year += year > 70 ? 1900 : 2000;
    // Spreadsheets in this project are US-formatted: month/day/year.
    return isoFromParts(year, match[1], match[2]);
  }

  match = text.match(/^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (match) {
    const month = MONTHS[match[1].toLowerCase()];
    if (month) return isoFromParts(match[3], month, match[2]);
  }

  match = text.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\.?,?\s+(\d{4})$/);
  if (match) {
    const month = MONTHS[match[2].toLowerCase()];
    if (month) return isoFromParts(match[3], month, match[1]);
  }

  if (/^\d{5}$/.test(text)) {
    // Excel/Sheets serial date (formatted values are normally strings, but be tolerant).
    const serial = Number(text);
    if (serial > 20000 && serial < 80000) {
      const date = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
      return isoFromParts(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    }
  }

  const timestamp = Date.parse(text);
  if (!Number.isNaN(timestamp)) {
    const date = new Date(timestamp);
    return isoFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
  }

  return null;
}

export function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDaysISO(iso, days) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function daysBetween(fromISO, toISO) {
  if (!fromISO || !toISO) return null;
  const [fy, fm, fd] = fromISO.split('-').map(Number);
  const [ty, tm, td] = toISO.split('-').map(Number);
  const from = Date.UTC(fy, fm - 1, fd);
  const to = Date.UTC(ty, tm - 1, td);
  return Math.round((to - from) / 86_400_000);
}

export function monthKey(iso) {
  return iso ? iso.slice(0, 7) : null;
}

export function monthLabel(key) {
  if (!key) return '';
  const [year, month] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, 1));
  return date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
}

export function formatStatus(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function deriveStatus(explicitStatus, deadlineISO, now = new Date(), opensISO = null) {
  const today = todayISO(now);
  const explicit = String(explicitStatus ?? '').trim().toLowerCase();
  const closedWords = ['closed', 'archived', 'expired', 'inactive', 'past'];
  const upcomingWords = ['upcoming', 'not open', 'scheduled', 'coming soon'];

  if (deadlineISO && deadlineISO < today) return 'closed';
  if (closedWords.includes(explicit)) return 'closed';
  if (opensISO && opensISO > today && (!deadlineISO || deadlineISO >= today)) return 'upcoming';
  if (upcomingWords.includes(explicit)) return 'upcoming';
  if (deadlineISO) {
    const days = daysBetween(today, deadlineISO);
    if (days !== null && days <= 14) return 'soon';
  }
  return 'open';
}

export function parseTags(value) {
  return String(value ?? '')
    .split(/[,;|]/)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function extractUrl(value) {
  const match = String(value ?? '').match(/https?:\/\/[^\s<>"')]+/i);
  return match ? match[0].replace(/[.,;]+$/, '') : '';
}

export function mapEntry(schema, row, rowNumber, now = new Date()) {
  const valueFor = (field) => {
    const header = schema.fields[field];
    if (!header) return '';
    const index = schema.headers.indexOf(header);
    return String(row[index] ?? '').trim();
  };

  const deadlineDate = parseDate(valueFor('deadline'));
  const opensDate = parseDate(valueFor('opens'));
  const awardRaw = valueFor('award');
  const raw = {};
  schema.headers.forEach((header, index) => {
    if (!header) return;
    raw[header] = String(row[index] ?? '').trim();
  });

  const extras = {};
  schema.extras.forEach((header) => {
    const index = schema.headers.indexOf(header);
    const value = String(row[index] ?? '').trim();
    if (value) extras[header] = value;
  });

  const name = valueFor('name') || 'Untitled scholarship';
  const tags = parseTags(valueFor('tags'));
  const category = valueFor('category') || tags[0] || 'Uncategorized';
  const sponsor = valueFor('sponsor');
  const description = valueFor('description');
  const statusRaw = valueFor('status');
  const url = valueFor('url') || extractUrl(description);

  const entry = {
    id: valueFor('id') || `row-${rowNumber}`,
    rowNumber,
    name,
    sponsor,
    category,
    tags,
    award: awardRaw,
    awardValue: parseAmount(awardRaw),
    deadline: valueFor('deadline'),
    deadlineDate,
    opens: valueFor('opens'),
    opensDate,
    status: statusRaw,
    effectiveStatus: deriveStatus(statusRaw, deadlineDate, now, opensDate),
    signups: toNumber(valueFor('signups')),
    url,
    description,
    eligibility: valueFor('eligibility'),
    extras,
    raw,
    searchText: [name, sponsor, category, tags.join(' '), description, statusRaw, valueFor('eligibility')]
      .join(' ')
      .toLowerCase(),
  };

  return entry;
}
