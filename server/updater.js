import { createHash } from 'node:crypto';
import { config } from './config.js';
import { parseAmount, parseDate, todayISO } from './mapping.js';

class UpdateError extends Error {
  constructor(message, statusCode = 502, code = 'UPDATE_FAILED') {
    super(message);
    this.name = 'UpdateError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function safeUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

function normalizeConfidence(value) {
  if (typeof value === 'string') {
    const label = value.trim().toLowerCase();
    if (label === 'high') return 0.9;
    if (label === 'medium') return 0.6;
    if (label === 'low') return 0.3;
  }
  return Math.min(Math.max(Number(value) || 0, 0), 1);
}

function parseJsonObject(text) {
  const trimmed = String(text ?? '')
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function tavilySearchQuery(query, { maxResults = 6, label = 'this search' } = {}) {
  if (!config.tavily.apiKey) {
    throw new UpdateError('TAVILY_API_KEY is not configured.', 503, 'TAVILY_NOT_CONFIGURED');
  }

  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: config.tavily.apiKey,
      query,
      search_depth: 'advanced',
      topic: 'general',
      max_results: maxResults,
      include_answer: true,
      include_raw_content: false,
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    let detail = '';
    try {
      const payload = await response.json();
      detail = payload?.detail ?? payload?.error ?? '';
    } catch {
      detail = await response.text().catch(() => '');
    }
    throw new UpdateError(
      `Tavily search failed (${response.status}). ${detail}`.trim(),
      502,
      'TAVILY_ERROR',
    );
  }

  const payload = await response.json();
  const results = (Array.isArray(payload.results) ? payload.results : [])
    .map((result) => ({
      title: String(result.title ?? '').trim(),
      url: safeUrl(result.url),
      content: String(result.content ?? '').trim(),
      score: Number(result.score) || 0,
    }))
    .filter((result) => result.title || result.url || result.content);

  if (results.length === 0) {
    throw new UpdateError(`No web sources were found for ${label}.`, 404, 'NO_SOURCES');
  }

  return {
    answer: typeof payload.answer === 'string' ? payload.answer : '',
    results,
  };
}

async function tavilySearch(entry) {
  const query = [
    entry.name,
    entry.sponsor,
    'scholarship application deadline award amount 2027 official',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 300);

  return tavilySearchQuery(query, { label: 'this scholarship' });
}

async function gemmaJson(prompt, { maxOutputTokens = 4096, timeoutMs = 60_000 } = {}) {
  if (!config.gemma.apiKey) {
    throw new UpdateError(
      'GEMMA_API_KEY is not configured. Add a Google AI Studio key to .env.',
      503,
      'GEMMA_NOT_CONFIGURED',
    );
  }

  const thinkingLevel = String(config.gemma.thinkingLevel ?? '').trim().toUpperCase();
  const useThinking = Boolean(thinkingLevel) && thinkingLevel !== 'OFF' && thinkingLevel !== 'NONE';

  const generationConfig = {
    temperature: 0.1,
    maxOutputTokens,
    ...(useThinking ? { thinkingConfig: { thinkingLevel } } : {}),
  };

  const request = async (body) =>
    fetch(
      `${config.gemma.baseUrl}/models/${encodeURIComponent(config.gemma.model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': config.gemma.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      },
    );

  const payloadBody = (config) => ({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: config,
  });

  let response = await request(payloadBody(generationConfig));

  if (!response.ok) {
    let detail = '';
    try {
      const payload = await response.json();
      detail = payload?.error?.message ?? '';
    } catch {
      detail = await response.text().catch(() => '');
    }

    // Older Gemma models reject thinkingConfig. Retry once without it so the
    // updater keeps working when GEMMA_MODEL is pointed at a different model.
    if (useThinking && response.status === 400 && /thinking/i.test(detail)) {
      console.warn(`[updater] ${config.gemma.model} rejected thinking level; retrying without it.`);
      response = await request(payloadBody({ temperature: 0.1, maxOutputTokens }));
      if (!response.ok) {
        let retryDetail = '';
        try {
          const payload = await response.json();
          retryDetail = payload?.error?.message ?? '';
        } catch {
          retryDetail = await response.text().catch(() => '');
        }
        throw new UpdateError(
          `Gemma request failed (${response.status}). ${retryDetail}`.trim(),
          502,
          'GEMMA_ERROR',
        );
      }
    } else {
      throw new UpdateError(
        `Gemma request failed (${response.status}). ${detail}`.trim(),
        502,
        'GEMMA_ERROR',
      );
    }
  }

  const payload = await response.json();
  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((part) => !part.thought)
    .map((part) => part.text ?? '')
    .join('')
    .trim();

  const parsed = parseJsonObject(text);
  if (!parsed || typeof parsed !== 'object') {
    console.warn('[updater] Gemma raw output:', text.slice(0, 1_500));
    throw new UpdateError(
      'Gemma did not return usable JSON. Try again or switch GEMMA_MODEL.',
      502,
      'GEMMA_BAD_JSON',
    );
  }

  return parsed;
}

async function geminiJson(prompt, { timeoutMs = 30_000 } = {}) {
  if (!config.gemma.apiKey) {
    throw new UpdateError('Google AI key is not configured.', 503, 'GEMMA_NOT_CONFIGURED');
  }

  const response = await fetch(
    `${config.gemma.baseUrl}/models/${encodeURIComponent(config.gemma.fallbackModel)}:generateContent`,
    {
      method: 'POST',
      headers: {
        'x-goog-api-key': config.gemma.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 2048,
          responseMimeType: 'application/json',
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    },
  );

  if (!response.ok) {
    let detail = '';
    try {
      const payload = await response.json();
      detail = payload?.error?.message ?? '';
    } catch {
      detail = await response.text().catch(() => '');
    }
    throw new UpdateError(
      `Gemini fallback failed (${response.status}). ${detail}`.trim(),
      502,
      'GEMINI_ERROR',
    );
  }

  const payload = await response.json();
  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((part) => !part.thought)
    .map((part) => part.text ?? '')
    .join('')
    .trim();
  const parsed = parseJsonObject(text);
  if (!parsed || typeof parsed !== 'object') {
    throw new UpdateError('Gemini fallback returned unusable JSON.', 502, 'GEMINI_BAD_JSON');
  }
  return parsed;
}

async function gemmaExtract(entry, search) {
  if (!config.gemma.apiKey) {
    throw new UpdateError(
      'GEMMA_API_KEY is not configured. Add a Google AI Studio key to .env.',
      503,
      'GEMMA_NOT_CONFIGURED',
    );
  }

  const sourceBlock = search.results
    .slice(0, 3)
    .map(
      (result, index) =>
        `SOURCE ${index + 1}\nTitle: ${result.title}\nURL: ${result.url}\nContent: ${result.content.slice(0, 800)}`,
    )
    .join('\n\n');

  const prompt = `You maintain a scholarship database for a high school counselling office.
Update the record using ONLY the current record and the web sources below. Do not invent facts.

CURRENT RECORD
Name: ${entry.name}
Provider: ${entry.sponsor || 'unknown'}
Money: ${entry.award || 'unknown'}
Applications open: ${entry.opensDate || entry.opens || 'unknown'}
Deadline: ${entry.deadlineDate || entry.deadline || 'unknown'}
Description: ${entry.description || 'none'}
Apply URL: ${entry.url || 'unknown'}
Today: ${todayISO()}

WEB SOURCES
${sourceBlock}

${search.answer ? `SEARCH ANSWER\n${search.answer}\n` : ''}
Return ONLY a JSON object with these keys:
{
  "money": "award amount exactly as written, or null",
  "appsOpen": "YYYY-MM-DD or null",
  "appsDeadline": "YYYY-MM-DD or null",
  "description": "1-2 original factual sentences, or null",
  "applyUrl": "official application or information URL, or null",
  "confidence": 0.0,
  "notes": "short note about what was found or uncertain"
}

Rules:
- Dates must be explicitly stated in a source. If only a month and day are shown, use the next upcoming year only when the cycle is clear. Otherwise null.
- Do not copy source text verbatim. Keep the description factual and concise.
- Prefer the awarding organization's own page over third-party scholarship sites.
- Money should be a short string such as "$5,000", "Up to $10,000", or "Full tuition".
- If a field is not reliably available, return null for it. Do not guess.
- If a school nomination or internal deadline is earlier than the final application deadline, use the earliest deadline the student must act on for appsDeadline and mention the later date in notes.
- Never return a different scholarship name.
- Be terse. Output only the JSON object, with no markdown fences or commentary.`;

  const parsed = await gemmaJson(prompt);
  const rawMoney = typeof parsed.money === 'string' ? parsed.money.trim().slice(0, 120) : '';
  const money = /^(n\/?a|none|not stated|unknown|null|varies)$/i.test(rawMoney) ? '' : rawMoney;

  return {
    money,
    appsOpen: parseDate(parsed.appsOpen),
    appsDeadline: parseDate(parsed.appsDeadline),
    description:
      typeof parsed.description === 'string'
        ? parsed.description
            .replace(/\s*Apply:\s*https?:\/\/\S+/i, '')
            .trim()
            .slice(0, 900)
        : '',
    applyUrl: safeUrl(parsed.applyUrl),
    confidence: normalizeConfidence(parsed.confidence),
    notes: typeof parsed.notes === 'string' ? parsed.notes.trim().slice(0, 300) : '',
  };
}

export function getUpdaterStatus() {
  return {
    tavily: Boolean(config.tavily.apiKey),
    gemma: Boolean(config.gemma.apiKey),
    model: config.gemma.model,
    thinkingLevel: config.gemma.thinkingLevel,
    ready: Boolean(config.tavily.apiKey && config.gemma.apiKey),
  };
}

export async function researchAward(entry) {
  const search = await tavilySearch(entry);
  const parsed = await gemmaExtract(entry, search);
  return {
    parsed,
    sources: search.results.slice(0, 5).map(({ title, url }) => ({ title, url })),
  };
}

function cleanDescription(value) {
  return String(value ?? '')
    .replace(/\s*Apply:\s*https?:\/\/\S+/i, '')
    .trim()
    .slice(0, 900);
}

function fallbackDescription({ name, sponsor, category, award }) {
  const kind =
    category && category.toLowerCase() !== 'other' ? `a ${category} award` : 'an award';
  const from = sponsor ? ` from ${sponsor}` : '';
  const worth = award ? ` worth ${award}` : '';
  return `${name} is ${kind}${from}${worth}. Check the official page for eligibility and application details.`;
}

function rawDiscoveryResults(search, query, notice) {
  const results = [];
  const seen = new Set();

  for (const result of search.results.slice(0, 8)) {
    const name = result.title || result.url;
    if (!name) continue;
    const key = `${name.toLowerCase()}|${result.url}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      id: createHash('sha1').update(key).digest('hex').slice(0, 12),
      name: name.slice(0, 200),
      sponsor: '',
      category: 'Other',
      award: '',
      awardValue: null,
      opens: '',
      opensDate: null,
      deadline: '',
      deadlineDate: null,
      eligibility: '',
      description: result.content.slice(0, 700),
      url: result.url,
      confidence: Math.min(Math.max(result.score, 0), 1),
      source: 'web',
      matchedSources: [],
    });
  }

  return {
    query,
    mode: 'web',
    results,
    sources: search.results.slice(0, 5).map(({ title, url }) => ({ title, url })),
    answer: search.answer,
    notice,
  };
}

/**
 * Free-text research for the bottom discovery panel. Tavily finds live
 * sources; Gemma turns them into structured awards the admin can append.
 */
export async function discoverAwards({ query } = {}) {
  const cleanQuery = String(query ?? '').trim().slice(0, 200);
  if (cleanQuery.length < 3) {
    throw new UpdateError('Enter a more specific search.', 400, 'BAD_QUERY');
  }

  const search = await tavilySearchQuery(
    `${cleanQuery} scholarships awards programs for high school students 2027 official`,
    { maxResults: 8, label: 'that search' },
  );

  const sourceBlock = search.results
    .slice(0, 4)
    .map(
      (result, index) =>
        `SOURCE ${index + 1}\nTitle: ${result.title}\nURL: ${result.url}\nContent: ${result.content.slice(0, 700)}`,
    )
    .join('\n\n');

  const prompt = `Find up to 4 high school scholarships or programs matching: ${cleanQuery}
Use ONLY these sources. Today is ${todayISO()}.

${sourceBlock}

${search.answer ? `SEARCH ANSWER\n${search.answer}\n` : ''}

Return ONLY JSON:
{"items":[{"name":"official name","sponsor":"provider","category":"STEM|Humanities|Leadership|Debate|Research|Arts|Need-Based|University Entrance|Local|National|US|UK|Other","award":"amount or null","opens":"YYYY-MM-DD or null","deadline":"YYYY-MM-DD or null","url":"official URL","description":"1-2 original factual sentences","eligibility":"short eligibility note or null","confidence":0.0}]}

Rules: write a description for every item in your own words; opens is the applications-open date and deadline is the closing date, using only dates stated in the sources or answer; never invent dates or amounts; prefer official pages; output JSON only, no analysis, no markdown.`;

  let parsed;
  let mode = 'gemma';
  let notice = '';

  try {
    parsed = await gemmaJson(prompt, { maxOutputTokens: 3072, timeoutMs: 20_000 });
  } catch (gemmaError) {
    try {
      parsed = await geminiJson(prompt, { timeoutMs: 30_000 });
      mode = 'gemini';
      notice = 'Gemma was slow, so results were structured with Gemini Flash.';
    } catch (geminiError) {
      console.warn('[discovery] Gemini fallback failed:', geminiError.message);
      return rawDiscoveryResults(
        search,
        cleanQuery,
        `Gemma could not structure the results (${gemmaError.message}). Showing raw Tavily results.`,
      );
    }
  }

  const items = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.items)
      ? parsed.items
      : [];
  if (items.length === 0 && search.results.length > 0) {
    return rawDiscoveryResults(search, cleanQuery, 'No verifiable items were extracted. Showing raw Tavily results.');
  }
  const seen = new Set();
  const results = [];

  for (const item of items.slice(0, 10)) {
    const name = String(item?.name ?? '').trim().slice(0, 200);
    if (!name) continue;
    const url = safeUrl(item?.url);
    const key = `${name.toLowerCase()}|${url}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const award =
      typeof item.award === 'number'
        ? `$${item.award.toLocaleString('en-US')}`
        : String(item.award ?? '').trim().slice(0, 120);
    const opensText = String(item.opens ?? '').trim().slice(0, 80);
    const opensDate = parseDate(opensText);
    const deadlineText = String(item.deadline ?? '').trim().slice(0, 80);
    const deadlineDate = parseDate(deadlineText);
    const sponsor = String(item.sponsor ?? '').trim().slice(0, 120);
    const category = String(item.category ?? 'Other').trim().slice(0, 60);
    const description =
      cleanDescription(item.description) ||
      fallbackDescription({ name, sponsor, category, award });
    const eligibility = String(item.eligibility ?? '').trim().slice(0, 200);

    results.push({
      id: createHash('sha1').update(key).digest('hex').slice(0, 12),
      name,
      sponsor,
      category,
      award,
      awardValue: parseAmount(award),
      opens: opensText,
      opensDate,
      deadline: deadlineText,
      deadlineDate,
      eligibility,
      description,
      url,
      confidence: normalizeConfidence(item.confidence),
      source: 'gemma',
      matchedSources: [],
    });
  }

  return {
    query: cleanQuery,
    mode,
    results,
    sources: search.results.slice(0, 5).map(({ title, url }) => ({ title, url })),
    answer: search.answer,
    notice: results.length === 0 ? 'No reliable opportunities were found for that search.' : notice,
  };
}

export function mergeResearch(entry, research, { hasUrlColumn = false } = {}) {
  const parsed = research.parsed;
  const changes = {};

  if (parsed.money && parsed.money.toLowerCase() !== 'null' && parsed.money !== entry.award) {
    changes.award = parsed.money;
  }
  if (parsed.appsOpen && parsed.appsOpen !== entry.opensDate) {
    changes.opens = parsed.appsOpen;
  }
  if (parsed.appsDeadline && parsed.appsDeadline !== entry.deadlineDate) {
    changes.deadline = parsed.appsDeadline;
  }

  const currentAbout = String(entry.description ?? '')
    .replace(/\s*Apply:\s*https?:\/\/\S+/i, '')
    .trim();
  const about = parsed.description || currentAbout;

  if (hasUrlColumn) {
    if (parsed.applyUrl && parsed.applyUrl !== entry.url) {
      changes.url = parsed.applyUrl;
    }
    if (about !== String(entry.description ?? '').trim()) {
      changes.description = about;
    }
  } else {
    const url = parsed.applyUrl || entry.url;
    const description = url
      ? `${about}${about ? ' ' : ''}Apply: ${url}`.trim()
      : about;

    if (description && description !== entry.description) {
      changes.description = description;
    }
  }

  return {
    changes,
    updated: Object.keys(changes).length > 0,
    confidence: parsed.confidence,
    notes: parsed.notes,
    sources: research.sources,
  };
}

export { UpdateError };
