import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function resolveRoot() {
  if (process.env.COSHUB_ROOT) return path.resolve(process.env.COSHUB_ROOT);
  if (typeof __dirname !== 'undefined') return path.resolve(__dirname, '..');
  try {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  } catch {
    return process.cwd();
  }
}

export const ROOT = resolveRoot();

function env(name, fallback = '') {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

function envInt(name, fallback) {
  const parsed = Number.parseInt(env(name, ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function envBool(name, fallback = false) {
  const value = env(name, '').toLowerCase();
  if (!value) return fallback;
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

function readServiceAccount(config) {
  const inline = env('GOOGLE_SERVICE_ACCOUNT_JSON', '');
  if (inline) {
    try {
      const raw = inline.trim().startsWith('{')
        ? inline
        : Buffer.from(inline, 'base64').toString('utf8');
      return JSON.parse(raw);
    } catch {
      console.warn('[config] GOOGLE_SERVICE_ACCOUNT_JSON could not be parsed; ignoring.');
      return null;
    }
  }

  const file = env('GOOGLE_SERVICE_ACCOUNT_FILE', env('GOOGLE_APPLICATION_CREDENTIALS', ''));
  if (!file) return null;

  const resolved = path.isAbsolute(file) ? file : path.resolve(ROOT, file);
  if (!fs.existsSync(resolved)) {
    console.warn(`[config] Service account file not found: ${resolved}`);
    return null;
  }

  try {
    return JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch (error) {
    console.warn(`[config] Service account file is not valid JSON: ${error.message}`);
    return null;
  }
}

function parseColumnOverrides() {
  const raw = env('SHEET_COLUMNS', '');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    console.warn('[config] SHEET_COLUMNS must be a JSON object; ignoring.');
    return {};
  }
}

const credentials = readServiceAccount();
const sheetId = env('SHEET_ID', '');
// An empty SHEET_NAME deliberately means "first tab" (useful before the tab
// name is known); omitting the variable entirely uses the default tab name.
const sheetName = process.env.SHEET_NAME === undefined ? 'Scholarships' : process.env.SHEET_NAME.trim();
const quotedSheet = `'${sheetName.replace(/'/g, "''")}'`;
const studentsSheetName = env('STUDENTS_SHEET_NAME', 'Students');
const quotedStudents = `'${studentsSheetName.replace(/'/g, "''")}'`;

export const config = {
  root: ROOT,
  port: envInt('PORT', 3000),
  host: env('HOST', '127.0.0.1'),
  openBrowser: envBool('OPEN_BROWSER', false),
  autoPort: envBool('AUTO_PORT', false),
  isProduction: env('NODE_ENV', 'development') === 'production',

  sheet: {
    id: sheetId,
    name: sheetName,
    range: env('SHEET_RANGE', sheetName ? `${quotedSheet}!A1:ZZ2000` : 'A1:ZZ2000'),
    appendRange: env('SHEET_APPEND_RANGE', sheetName ? `${quotedSheet}!A1` : 'A1'),
    studentsName: studentsSheetName,
    studentsRange: env(
      'STUDENTS_RANGE',
      studentsSheetName ? `${quotedStudents}!A1:B2000` : '',
    ),
    columns: parseColumnOverrides(),
    credentials,
    configured: Boolean(sheetId && credentials?.client_email && credentials?.private_key),
  },

  demoFile: env('DEMO_DATA_FILE', 'data/demo-sheet.json'),

  tavily: {
    apiKey: env('TAVILY_API_KEY', ''),
  },

  llm: {
    apiKey: env('LLM_API_KEY', env('OPENAI_API_KEY', '')),
    baseUrl: env('LLM_BASE_URL', env('OPENAI_BASE_URL', 'https://api.openai.com/v1')).replace(/\/+$/, ''),
    model: env('LLM_MODEL', 'gpt-4o-mini'),
    webSearch: envBool('LLM_WEB_SEARCH', false),
  },

  gemma: {
    // The updater uses Google AI Studio's Gemma endpoint. LLM_API_KEY is
    // accepted as a fallback for setups that only provide one AI key.
    apiKey: env(
      'GEMMA_API_KEY',
      env('GEMINI_API_KEY', env('GOOGLE_AI_API_KEY', env('LLM_API_KEY', ''))),
    ),
    model: env('GEMMA_MODEL', 'gemma-4-26b-a4b-it'),
    // Gemma 4 spends most of its latency in hidden thinking. MINIMAL skips it
    // and returns the same JSON roughly 10x faster. Set to OFF to disable.
    thinkingLevel: env('GEMMA_THINKING_LEVEL', 'MINIMAL'),
    fallbackModel: env('GEMINI_FALLBACK_MODEL', 'gemini-3.5-flash-lite'),
    baseUrl: env('GEMMA_BASE_URL', 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, ''),
  },

  discovery: {
    enabled: envBool('DISCOVERY_ENABLED', true),
    maxResults: Math.min(Math.max(envInt('DISCOVERY_MAX_RESULTS', 8), 1), 15),
    rateLimitPerMinute: Math.max(envInt('DISCOVERY_RATE_LIMIT', 8), 1),
  },

  updates: {
    rateLimitPerMinute: Math.max(envInt('UPDATE_RATE_LIMIT', 40), 1),
  },

  cacheTtlMs: Math.max(envInt('CACHE_TTL_SECONDS', 60), 5) * 1000,
};
