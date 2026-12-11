import 'dotenv/config';

const query = process.argv.slice(2).join(' ').trim();
if (!query) {
  console.error('Usage: node scripts/research.mjs "query"');
  process.exit(1);
}
if (!process.env.TAVILY_API_KEY) {
  console.error('TAVILY_API_KEY is not set.');
  process.exit(1);
}

const response = await fetch('https://api.tavily.com/search', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    api_key: process.env.TAVILY_API_KEY,
    query,
    search_depth: 'advanced',
    topic: 'general',
    max_results: 8,
    include_answer: true,
    include_raw_content: false,
  }),
});

const payload = await response.json();
if (!response.ok) {
  console.error(response.status, payload);
  process.exit(1);
}

console.log('QUERY:', query);
if (payload.answer) console.log('\nANSWER:\n', payload.answer);
for (const result of payload.results ?? []) {
  console.log(`\n--- ${result.title}\n${result.url}\n${String(result.content ?? '').slice(0, 900)}`);
}
