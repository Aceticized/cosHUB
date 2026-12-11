import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import express from 'express';
import { config, ROOT } from './config.js';
import {
  appendEntry,
  deleteAward,
  getAwardEntry,
  getDataset,
  getSourceInfo,
  invalidateCache,
  StoreError,
  updateAwardFields,
} from './store.js';
import { computeStats } from './stats.js';
import { discover, DiscoveryError, getIntegrations } from './discover.js';
import {
  discoverAwards,
  getUpdaterStatus,
  mergeResearch,
  researchAward,
  UpdateError,
} from './updater.js';
import { daysBetween, monthKey, parseDate, todayISO } from './mapping.js';

const app = express();
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data:",
      "connect-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  next();
});

app.use(express.json({ limit: '128kb' }));

app.use((req, res, next) => {
  if (!req.path.startsWith('/api')) return next();
  const started = Date.now();
  res.on('finish', () => {
    if (req.method !== 'GET' || res.statusCode >= 400) {
      console.log(`[api] ${req.method} ${req.path} ${res.statusCode} ${Date.now() - started}ms`);
    }
  });
  return next();
});

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

// Express 4 does not forward rejected async handlers to the error middleware.
function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function publicDataset(dataset) {
  return {
    source: dataset.source,
    sheetName: dataset.sheetName,
    headers: dataset.headers,
    schema: {
      fields: dataset.schema.fields,
      columns: dataset.schema.columns,
      extras: dataset.schema.extras,
    },
    warnings: dataset.warnings,
    lastUpdated: dataset.lastUpdated,
    total: dataset.entries.length,
  };
}

function decorateEntries(dataset) {
  const today = todayISO();
  return dataset.entries.map((entry) => ({
    ...entry,
    daysUntil: entry.deadlineDate ? daysBetween(today, entry.deadlineDate) : null,
    dueMonth: entry.deadlineDate ? monthKey(entry.deadlineDate) : null,
  }));
}

const DISCOVERY_FIELDS = new Set([
  'name',
  'sponsor',
  'category',
  'award',
  'deadline',
  'status',
  'url',
  'description',
  'eligibility',
  'signups',
  'tags',
  'opens',
]);

function validateFields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new StoreError('Expected a "fields" object.', 400);
  }

  const fields = {};
  for (const [key, value] of Object.entries(input)) {
    if (!DISCOVERY_FIELDS.has(key)) continue;
    if (value === null || value === undefined) continue;
    const text = String(value).trim();
    if (!text) continue;
    if (text.length > 2_000) {
      throw new StoreError(`Field "${key}" is too long.`, 400);
    }
    fields[key] = text;
  }

  if (!fields.name) throw new StoreError('A scholarship name is required.', 400);
  fields.name = fields.name.slice(0, 200);

  if (fields.url) {
    try {
      const parsed = new URL(fields.url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') fields.url = '';
    } catch {
      fields.url = '';
    }
  }

  if (!fields.status) fields.status = 'Open';
  return fields;
}

const EDIT_FIELDS = new Set(['name', 'award', 'opens', 'deadline', 'description', 'tags', 'url']);

function validateEditFields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new StoreError('Expected an object of edited fields.', 400);
  }

  const fields = {};
  for (const [key, value] of Object.entries(input)) {
    if (!EDIT_FIELDS.has(key)) continue;
    const text = String(value ?? '').trim();

    if (key === 'name') {
      if (!text) throw new StoreError('A scholarship name is required.', 400);
      fields.name = text.slice(0, 200);
      continue;
    }

    if (key === 'opens' || key === 'deadline') {
      if (!text) {
        fields[key] = '';
        continue;
      }
      const iso = parseDate(text);
      if (!iso) throw new StoreError(`"${text}" is not a valid date.`, 400);
      fields[key] = iso;
      continue;
    }

    if (key === 'description') {
      if (text.length > 2_000) throw new StoreError('Description is too long.', 400);
      fields.description = text;
      continue;
    }

    if (key === 'url') {
      if (!text) {
        fields.url = '';
        continue;
      }
      try {
        const parsed = new URL(text);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('invalid protocol');
        }
        fields.url = parsed.toString().slice(0, 500);
      } catch {
        throw new StoreError('Application link must be a valid http(s) URL.', 400);
      }
      continue;
    }

    fields[key] = text.slice(0, 500);
  }

  if (!fields.name) throw new StoreError('A scholarship name is required.', 400);
  return fields;
}

/* ------------------------------------------------------------------ */
/* Rate limiting (discovery only)                                      */
/* ------------------------------------------------------------------ */

const rateBuckets = new Map();
const updateBuckets = new Map();

function checkUpdateRateLimit(ip) {
  const now = Date.now();
  const windowStart = now - 60_000;
  const hits = (updateBuckets.get(ip) ?? []).filter((timestamp) => timestamp > windowStart);
  if (hits.length >= config.updates.rateLimitPerMinute) {
    throw new UpdateError(
      `Too many detail updates. Try again in a minute (limit ${config.updates.rateLimitPerMinute}/min).`,
      429,
      'RATE_LIMITED',
    );
  }
  hits.push(now);
  updateBuckets.set(ip, hits);
  if (updateBuckets.size > 500) {
    for (const [key, timestamps] of updateBuckets) {
      if (!timestamps.some((timestamp) => timestamp > windowStart)) updateBuckets.delete(key);
    }
  }
}

function checkRateLimit(ip) {
  const now = Date.now();
  const windowStart = now - 60_000;
  const hits = (rateBuckets.get(ip) ?? []).filter((timestamp) => timestamp > windowStart);
  if (hits.length >= config.discovery.rateLimitPerMinute) {
    throw new DiscoveryError(
      `Too many discovery requests. Try again in a minute (limit ${config.discovery.rateLimitPerMinute}/min).`,
      429,
      'RATE_LIMITED',
    );
  }
  hits.push(now);
  rateBuckets.set(ip, hits);
  if (rateBuckets.size > 500) {
    for (const [key, timestamps] of rateBuckets) {
      if (!timestamps.some((timestamp) => timestamp > windowStart)) rateBuckets.delete(key);
    }
  }
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

app.get('/api/status', asyncRoute(async (req, res) => {
  const integrations = getIntegrations();
  const source = getSourceInfo();
  const base = {
    ok: true,
    source,
    integrations,
    updater: getUpdaterStatus(),
    serverTime: new Date().toISOString(),
  };

  try {
    const dataset = await getDataset();
    res.json({
      ...base,
      connected: true,
      sheetName: dataset.sheetName,
      headers: dataset.headers,
      schema: publicDataset(dataset).schema,
      warnings: dataset.warnings,
      lastUpdated: dataset.lastUpdated,
      total: dataset.entries.length,
    });
  } catch (error) {
    res.json({
      ...base,
      ok: false,
      connected: false,
      error: error.message,
      warnings: [],
    });
  }
}));

app.get('/api/entries', asyncRoute(async (req, res) => {
  const dataset = await getDataset();
  res.json({
    ...publicDataset(dataset),
    entries: decorateEntries(dataset),
  });
}));

app.get('/api/stats', asyncRoute(async (req, res) => {
  const dataset = await getDataset();
  const stats = computeStats(dataset.entries);
  res.json({
    ...stats,
    source: dataset.source,
    sheetName: dataset.sheetName,
    lastUpdated: dataset.lastUpdated,
  });
}));

app.post('/api/refresh', asyncRoute(async (req, res) => {
  invalidateCache();
  const dataset = await getDataset({ force: true });
  res.json({
    ok: true,
    ...publicDataset(dataset),
    stats: computeStats(dataset.entries).totals,
  });
}));

app.post('/api/discover', asyncRoute(async (req, res) => {
  checkRateLimit(req.ip ?? 'unknown');
  const { query, useLlm } = req.body ?? {};
  const result = await discover({ query, useLlm });
  res.json({ ok: true, ...result, integrations: getIntegrations() });
}));

app.post('/api/discover/gemma', asyncRoute(async (req, res) => {
  checkRateLimit(req.ip ?? 'unknown');
  const result = await discoverAwards({ query: req.body?.query });
  res.json({
    ok: true,
    ...result,
    integrations: getIntegrations(),
    updater: getUpdaterStatus(),
  });
}));

app.post('/api/entries', asyncRoute(async (req, res) => {
  const fields = validateFields(req.body?.fields);
  const result = await appendEntry(fields);
  res.status(201).json({ ok: true, ...result });
}));

app.post('/api/awards/update', asyncRoute(async (req, res) => {
  checkUpdateRateLimit(req.ip ?? 'unknown');
  const { name, rowNumber } = req.body ?? {};
  if (!name && !rowNumber) {
    throw new UpdateError('Choose an award to update.', 400, 'BAD_REQUEST');
  }

  const { dataset, entry } = await getAwardEntry({ name, rowNumber });
  const research = await researchAward(entry);
  const merged = mergeResearch(entry, research, {
    hasUrlColumn: Boolean(dataset.schema.fields.url),
  });

  if (!merged.updated) {
    res.json({
      ok: true,
      updated: false,
      entry,
      changes: {},
      sources: merged.sources,
      confidence: merged.confidence,
      notes: merged.notes,
    });
    return;
  }

  const updated = await updateAwardFields(
    { name: entry.name, rowNumber: entry.rowNumber },
    merged.changes,
  );
  res.json({
    ok: true,
    updated: true,
    entry: updated,
    changes: merged.changes,
    sources: merged.sources,
    confidence: merged.confidence,
    notes: merged.notes,
  });
}));

app.post('/api/awards/edit', asyncRoute(async (req, res) => {
  const { name, rowNumber } = req.body ?? {};
  if (!name && !rowNumber) {
    throw new StoreError('Choose an award to edit.', 400);
  }
  const fields = validateEditFields(req.body?.fields);

  const { entry } = await getAwardEntry({ name, rowNumber });
  const updated = await updateAwardFields(
    { name: entry.name, rowNumber: entry.rowNumber },
    fields,
  );
  res.json({ ok: true, entry: updated });
}));

app.post('/api/awards/delete', asyncRoute(async (req, res) => {
  const { name, rowNumber } = req.body ?? {};
  if (!name && !rowNumber) {
    throw new StoreError('Choose an award to delete.', 400);
  }
  const result = await deleteAward({ name, rowNumber });
  res.json({ ok: true, ...result });
}));

app.use('/api', (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown API route.' } });
});

/* ------------------------------------------------------------------ */
/* Static front end                                                    */
/* ------------------------------------------------------------------ */

const publicDir = path.join(ROOT, 'public');

// The attached cosHUB logo wins if it has been dropped into /public. Otherwise
// the front end swaps in an inline wordmark without a broken-image flash.
app.get('/logo', (req, res) => {
  const candidates = ['logo.png', 'logo.svg', 'logo.webp', 'logo.jpg'];
  for (const candidate of candidates) {
    const filePath = path.join(publicDir, candidate);
    if (fs.existsSync(filePath)) {
      res.sendFile(filePath);
      return;
    }
  }
  res.status(404).type('text/plain').send('No logo file yet.');
});

app.use(
  express.static(publicDir, {
    index: false,
    etag: true,
    maxAge: 0,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  }),
);

app.get('*', (req, res) => {
  // Avoid a 404 request for /logo when no logo file has been supplied yet: the
  // front end shows its inline wordmark fallback instead.
  const logoAvailable = ['logo.png', 'logo.svg', 'logo.webp', 'logo.jpg'].some((candidate) =>
    fs.existsSync(path.join(publicDir, candidate)),
  );
  let html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  if (!logoAvailable) html = html.replace('src="/logo"', 'data-logo-src="/logo"');

  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(html);
});

/* ------------------------------------------------------------------ */
/* Error handling                                                      */
/* ------------------------------------------------------------------ */

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  const status =
    error.statusCode ?? error.status ?? (error.type === 'entity.too.large' ? 413 : 500);
  if (status >= 500 && status !== 503) {
    console.error(`[error] ${error.message}`);
  } else {
    console.warn(`[warn] ${status} ${error.message}`);
  }

  res.status(status).json({
    error: {
      code: error.code ?? (status === 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST'),
      message: error.message,
    },
  });
});

function openBrowser(url) {
  const options = { detached: true, stdio: 'ignore' };
  try {
    let child;
    if (process.platform === 'win32') {
      child = spawn('cmd.exe', ['/c', 'start', '', url], {
        ...options,
        windowsHide: true,
      });
    } else if (process.platform === 'darwin') {
      child = spawn('open', [url], options);
    } else {
      child = spawn('xdg-open', [url], options);
    }
    child.on('error', (error) => {
      console.warn(`[server] Could not open the browser: ${error.message}`);
    });
    child.unref();
  } catch (error) {
    console.warn(`[server] Could not open the browser: ${error.message}`);
  }
}

function isPortReachable(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(400);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

let activeServer = null;

async function startListening(port, retriesLeft) {
  if (config.autoPort && (await isPortReachable(port))) {
    if (retriesLeft > 0) {
      console.warn(`[server] Port ${port} is in use; trying ${port + 1}.`);
      await startListening(port + 1, retriesLeft - 1);
      return;
    }
  }

  const attempt = app.listen(port, config.host, () => {
    activeServer = attempt;
    const mode = config.sheet.configured ? 'Google Sheets' : 'demo data';
    const localOnly = config.host === '127.0.0.1' || config.host === 'localhost';
    console.log(`\n  cosHUB  http://127.0.0.1:${port}`);
    console.log(`  access:  ${config.host}${localOnly ? ' (local only)' : ''}`);
    console.log(`  source:  ${mode}`);
    console.log(`  tavily:  ${config.tavily.apiKey ? 'configured' : 'off'}`);
    console.log(`  llm:     ${config.llm.apiKey ? `${config.llm.model}${config.llm.webSearch ? ' (web search)' : ''}` : 'off'}`);
    console.log(`  gemma:   ${config.gemma.apiKey ? config.gemma.model : 'off'}\n`);

    if (config.sheet.id && !config.sheet.configured) {
      console.warn(
        '[config] SHEET_ID is set, but no service account credentials were loaded. Running in demo mode.',
      );
    }

    if (config.openBrowser) openBrowser(`http://127.0.0.1:${port}`);
  });

  attempt.on('error', (error) => {
    if (error.code === 'EADDRINUSE' && config.autoPort && retriesLeft > 0) {
      console.warn(`[server] Port ${port} is in use; trying ${port + 1}.`);
      startListening(port + 1, retriesLeft - 1).catch((retryError) => {
        console.error('[server]', retryError);
        process.exit(1);
      });
      return;
    }

    if (error.code === 'EADDRINUSE') {
      console.error(`\n[server] Port ${port} is already in use.`);
      console.error('Stop the process using it, or start on another port:');
      console.error('  PowerShell: $env:PORT=3001; npm start');
      console.error('  or add PORT=3001 to .env');
      console.error('  or add AUTO_PORT=1 to .env to try the next port automatically.\n');
      process.exit(1);
    }

    console.error('[server]', error);
    process.exit(1);
  });
}

startListening(config.port, 10).catch((error) => {
  console.error('[server]', error);
  process.exit(1);
});

function shutdown(signal) {
  console.log(`\n[server] ${signal} received, closing.`);
  if (!activeServer) process.exit(0);
  activeServer.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (error) => console.error('[unhandledRejection]', error));
