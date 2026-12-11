import { createHash } from 'node:crypto';
import { config } from './config.js';
import { parseAmount, parseDate } from './mapping.js';

class DiscoveryError extends Error {
  constructor(message, statusCode = 502, code = 'DISCOVERY_FAILED') {
    super(message);
    this.name = 'DiscoveryError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function getIntegrations() {
  return {
    tavily: Boolean(config.tavily.apiKey),
    llm: Boolean(config.llm.apiKey),
    llmWebSearch: config.llm.webSearch,
    llmModel: config.llm.model,
    gemma: Boolean(config.gemma.apiKey),
    gemmaModel: config.gemma.model,
    discoveryEnabled: config.discovery.enabled,
    maxResults: config.discovery.maxResults,
  };
}

function safeUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

function resultId(value) {
  return createHash('sha1').update(value).digest('hex').slice(0, 12);
}

function cleanDeadline(value) {
  if (!value) return { deadline: '', deadlineDate: null };
  const text = String(value).trim();
  if (!text || /^(n\/?a|none|rolling|varies|see website)$/i.test(text)) {
    return { deadline: text, deadlineDate: null };
  }
  return { deadline: text, deadlineDate: parseDate(text) };
}

function normalizeAward(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? `$${value.toLocaleString('en-US')}` : '';
  }
  return String(value).trim().slice(0, 120);
}

async function tavilySearch(query) {
  if (!config.tavily.apiKey) return null;

  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: config.tavily.apiKey,
      query,
      search_depth: 'advanced',
      topic: 'general',
      max_results: config.discovery.maxResults,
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
    throw new DiscoveryError(
      `Tavily search failed (${response.status}). ${detail}`.trim(),
      response.status === 401 || response.status === 403 ? 502 : 502,
      'TAVILY_ERROR',
    );
  }

  const payload = await response.json();
  const results = Array.isArray(payload.results) ? payload.results : [];
  return {
    answer: typeof payload.answer === 'string' ? payload.answer : '',
    results: results
      .map((result) => ({
        title: String(result.title ?? '').trim(),
        url: safeUrl(result.url),
        content: String(result.content ?? '').trim(),
        score: Number(result.score) || 0,
        publishedDate: result.published_date ?? null,
      }))
      .filter((result) => result.title || result.url || result.content),
  };
}

function compactSources(sources) {
  return sources.map((source) => ({
    title: source.title.slice(0, 200),
    url: source.url,
    content: source.content.slice(0, 1_500),
  }));
}

function parseJsonObject(text) {
  const trimmed = String(text ?? '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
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

async function callLlm(messages, { useWebSearch = false } = {}) {
  const body = {
    model: config.llm.model,
    messages,
    temperature: 0.2,
    response_format: { type: 'json_object' },
  };
  if (useWebSearch) body.web_search_options = {};

  const send = async (payload) => fetch(`${config.llm.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.llm.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60_000),
  });

  let response = await send(body);
  if (response.status === 400) {
    // Some OpenAI-compatible providers reject response_format; retry without it.
    const fallback = { ...body };
    delete fallback.response_format;
    response = await send(fallback);
  }

  if (!response.ok) {
    let detail = '';
    try {
      const payload = await response.json();
      detail = payload?.error?.message ?? payload?.message ?? '';
    } catch {
      detail = await response.text().catch(() => '');
    }
    throw new DiscoveryError(
      `LLM request failed (${response.status}). ${detail}`.trim(),
      502,
      'LLM_ERROR',
    );
  }

  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  if (!content) throw new DiscoveryError('The LLM returned an empty response.', 502, 'LLM_EMPTY');
  return content;
}

function normalizeLlmResult(item, query, sources) {
  const name = String(item?.name ?? item?.title ?? '').trim();
  if (!name) return null;
  const url = safeUrl(item?.url ?? item?.link ?? '');
  const { deadline, deadlineDate } = cleanDeadline(item?.deadline ?? item?.due ?? '');
  const award = normalizeAward(item?.award ?? item?.amount ?? '');
  const category = String(item?.category ?? item?.type ?? '').trim().slice(0, 60);
  const sponsor = String(item?.sponsor ?? item?.organization ?? '').trim().slice(0, 120);
  const description = String(item?.description ?? item?.summary ?? '').trim().slice(0, 800);
  const eligibility = String(item?.eligibility ?? '').trim().slice(0, 200);
  const confidence = Math.min(Math.max(Number(item?.confidence) || 0.6, 0), 1);

  return {
    id: resultId(`${name}|${url}|${deadline}`),
    name: name.slice(0, 200),
    sponsor,
    category,
    award,
    awardValue: parseAmount(award),
    deadline,
    deadlineDate,
    eligibility,
    description,
    url,
    confidence,
    source: 'llm',
    query,
    matchedSources: sources
      .filter((source) => source.url && url && (source.url === url || source.url.startsWith(url) || url.startsWith(source.url)))
      .slice(0, 3),
  };
}

async function extractWithLlm(query, sources) {
  const system = `You extract verifiable scholarship opportunities from web research.
Return ONLY a JSON object with a "scholarships" array. Each item must have:
- "name": official scholarship name
- "sponsor": organization offering it, or ""
- "category": one of STEM, Arts, Writing, Athletics, Merit, Need-Based, First-Gen, Community Service, Business, Local, or ""
- "award": award amount as written, or ""
- "deadline": application deadline in YYYY-MM-DD format, or "" if not explicitly stated
- "url": official application or information URL, or ""
- "description": one or two factual sentences
- "eligibility": who can apply, or ""
- "confidence": number from 0 to 1
Rules: do not invent deadlines, amounts, or URLs. Only include opportunities for high school students. Skip duplicates. If nothing verifiable is present, return {"scholarships": []}.`;

  const sourceBlock = sources.length
    ? `Research sources:\n${JSON.stringify(compactSources(sources))}`
    : 'Use web search to find current scholarship opportunities.';

  const content = await callLlm(
    [
      { role: 'system', content: system },
      { role: 'user', content: `Find up-to-date high school scholarships for: ${query}\n\n${sourceBlock}` },
    ],
    { useWebSearch: sources.length === 0 && config.llm.webSearch },
  );

  const parsed = parseJsonObject(content);
  const rawItems = Array.isArray(parsed?.scholarships) ? parsed.scholarships : [];
  return rawItems
    .slice(0, 10)
    .map((item) => normalizeLlmResult(item, query, sources))
    .filter(Boolean);
}

function tavilyFallbackResults(search, query) {
  return search.results
    .slice(0, config.discovery.maxResults)
    .map((result) => {
      const title = result.title || result.url || 'Untitled result';
      return {
        id: resultId(`${title}|${result.url}`),
        name: title.slice(0, 200),
        sponsor: '',
        category: '',
        award: '',
        awardValue: null,
        deadline: '',
        deadlineDate: null,
        eligibility: '',
        description: (result.content || search.answer || '').slice(0, 500),
        url: result.url,
        confidence: Math.min(Math.max(result.score, 0), 1),
        source: 'web',
        query,
        matchedSources: [],
      };
    });
}

function dedupe(results) {
  const seen = new Set();
  return results.filter((result) => {
    const key = `${result.name.toLowerCase()}|${result.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function discover({ query, useLlm = true } = {}) {
  if (!config.discovery.enabled) {
    throw new DiscoveryError('Discovery is disabled by configuration.', 503, 'DISABLED');
  }

  const cleanQuery = String(query ?? '').trim().slice(0, 200);
  if (cleanQuery.length < 3) {
    throw new DiscoveryError('Enter a more specific search query.', 400, 'BAD_QUERY');
  }

  const integrations = getIntegrations();
  const tavily = integrations.tavily ? await tavilySearch(cleanQuery) : null;
  const wantLlm = useLlm !== false && integrations.llm;

  if (!tavily && !integrations.llm) {
    throw new DiscoveryError(
      'No research source is configured. Add TAVILY_API_KEY and/or LLM_API_KEY to .env.',
      503,
      'NOT_CONFIGURED',
    );
  }

  if (!tavily && !integrations.llmWebSearch) {
    throw new DiscoveryError(
      'An LLM is configured but has no web access. Add TAVILY_API_KEY, or set LLM_WEB_SEARCH=true for a search-enabled model.',
      503,
      'NOT_CONFIGURED',
    );
  }

  if (wantLlm) {
    let extracted = [];
    let extractionError = '';
    try {
      extracted = await extractWithLlm(cleanQuery, tavily?.results ?? []);
    } catch (error) {
      extractionError = error.message;
    }

    if (extracted.length > 0) {
      return {
        query: cleanQuery,
        mode: 'llm',
        results: dedupe(extracted),
        sources: (tavily?.results ?? []).slice(0, 5).map(({ title, url }) => ({ title, url })),
        answer: tavily?.answer ?? '',
        notice: extractionError ? `Extraction warning: ${extractionError}` : '',
      };
    }

    if (tavily) {
      return {
        query: cleanQuery,
        mode: 'web',
        results: dedupe(tavilyFallbackResults(tavily, cleanQuery)),
        sources: tavily.results.slice(0, 5).map(({ title, url }) => ({ title, url })),
        answer: tavily.answer,
        notice: extractionError
          ? `LLM extraction failed, showing raw web results. ${extractionError}`
          : 'No structured scholarships were extracted; showing raw web results.',
      };
    }

    throw new DiscoveryError(
      extractionError || 'The LLM could not find verifiable scholarships for that query.',
      502,
      'LLM_ERROR',
    );
  }

  return {
    query: cleanQuery,
    mode: 'web',
    results: dedupe(tavilyFallbackResults(tavily, cleanQuery)),
    sources: tavily.results.slice(0, 5).map(({ title, url }) => ({ title, url })),
    answer: tavily.answer,
    notice: '',
  };
}

export { DiscoveryError };
