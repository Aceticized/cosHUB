import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSchema,
  daysBetween,
  deriveStatus,
  mapEntry,
  normalizeHeader,
  parseAmount,
  parseDate,
  todayISO,
} from '../server/mapping.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));

const NOW = new Date(2026, 11, 10, 12, 0, 0); // Dec 10, 2026 (local)

test('normalizeHeader strips punctuation and casing', () => {
  assert.equal(normalizeHeader('  Sign-Ups (#) '), 'sign ups');
  assert.equal(normalizeHeader('Award Amount (USD)'), 'award amount usd');
});

test('buildSchema detects aliases and keeps extra columns', () => {
  const headers = [
    'Scholarship Name',
    'Sponsor',
    'Award Amount (USD)',
    'Applications Close',
    '# of Sign Ups',
    'Committee Rank',
  ];
  const schema = buildSchema(headers);

  assert.equal(schema.fields.name, 'Scholarship Name');
  assert.equal(schema.fields.sponsor, 'Sponsor');
  assert.equal(schema.fields.award, 'Award Amount (USD)');
  assert.equal(schema.fields.deadline, 'Applications Close');
  assert.equal(schema.fields.signups, '# of Sign Ups');
  assert.deepEqual(schema.extras, ['Committee Rank']);
});

test('buildSchema honours explicit overrides', () => {
  const schema = buildSchema(['Award Title', 'Total Value'], {
    name: 'Award Title',
    award: 'Total Value',
  });
  assert.equal(schema.fields.name, 'Award Title');
  assert.equal(schema.fields.award, 'Total Value');
});

test('parseAmount handles currency, ranges, and suffixes', () => {
  assert.equal(parseAmount('$20,000'), 20000);
  assert.equal(parseAmount('$1,000 – $5,000'), 1000);
  assert.equal(parseAmount('up to $2.5k'), 2500);
  assert.equal(parseAmount('1.2 million'), 1200000);
  assert.equal(parseAmount('Full tuition'), null);
  assert.equal(parseAmount(''), null);
});

test('parseDate accepts common sheet formats and rejects bad dates', () => {
  assert.equal(parseDate('2027-01-31'), '2027-01-31');
  assert.equal(parseDate('1/31/2027'), '2027-01-31');
  assert.equal(parseDate('1/31/27'), '2027-01-31');
  assert.equal(parseDate('January 31, 2027'), '2027-01-31');
  assert.equal(parseDate('31 Jan 2027'), '2027-01-31');
  assert.equal(parseDate('2027-02-30'), null);
  assert.equal(parseDate('not a date'), null);
  assert.equal(parseDate(''), null);
});

test('deriveStatus prefers past deadlines, then explicit states, then urgency', () => {
  assert.equal(deriveStatus('Open', '2026-12-01', NOW), 'closed');
  assert.equal(deriveStatus('Closed', '2027-06-01', NOW), 'closed');
  assert.equal(deriveStatus('Upcoming', '2027-06-01', NOW), 'upcoming');
  assert.equal(deriveStatus('', '2026-12-18', NOW), 'soon');
  assert.equal(deriveStatus('', '2027-02-01', NOW), 'open');
  assert.equal(deriveStatus('', '', NOW), 'open');
});

test('deriveStatus uses a future open date to mark upcoming awards', () => {
  assert.equal(deriveStatus('', '2027-06-01', NOW, '2027-01-15'), 'upcoming');
  assert.equal(deriveStatus('', '2026-12-01', NOW, '2027-01-15'), 'closed');
  assert.equal(deriveStatus('', '2027-06-01', NOW, '2026-10-01'), 'open');
  assert.equal(deriveStatus('', '', NOW, '2027-01-15'), 'upcoming');
});

test('daysBetween and todayISO are timezone-safe date math', () => {
  assert.equal(todayISO(NOW), '2026-12-10');
  assert.equal(daysBetween('2026-12-10', '2026-12-31'), 21);
  assert.equal(daysBetween('2026-12-31', '2026-12-10'), -21);
});

test('mapEntry normalizes a spreadsheet row without losing raw data', () => {
  const headers = ['ID', 'Scholarship', 'Sponsor', 'Type', 'Award', 'Deadline', 'Status', 'Sign-Ups', 'Apply Link', 'Custom Field'];
  const schema = buildSchema(headers);
  const row = [
    'SCH-9',
    'Test Scholarship',
    'Example Foundation',
    'STEM',
    '$10,000',
    '12/20/2026',
    'Open',
    '42',
    'https://example.org/apply',
    'keep me',
  ];

  const entry = mapEntry(schema, row, 7, NOW);
  assert.equal(entry.id, 'SCH-9');
  assert.equal(entry.rowNumber, 7);
  assert.equal(entry.name, 'Test Scholarship');
  assert.equal(entry.awardValue, 10000);
  assert.equal(entry.deadlineDate, '2026-12-20');
  assert.equal(entry.effectiveStatus, 'soon');
  assert.equal(entry.signups, 42);
  assert.equal(entry.extras['Custom Field'], 'keep me');
  assert.match(entry.searchText, /example foundation/);
});

test('cosHUB sheet headers map to name, award, opens, deadline, description, tags', () => {
  const headers = ['Scholarship', 'Money', 'AppsOpen', 'AppsDeadline', 'Description', 'Tags'];
  const schema = buildSchema(headers);
  assert.equal(schema.fields.name, 'Scholarship');
  assert.equal(schema.fields.award, 'Money');
  assert.equal(schema.fields.opens, 'AppsOpen');
  assert.equal(schema.fields.deadline, 'AppsDeadline');
  assert.equal(schema.fields.description, 'Description');
  assert.equal(schema.fields.tags, 'Tags');

  const row = [
    'Nancy Fairley Scholarship',
    '$3,000',
    '2027-03-31',
    '2027-06-30',
    'IB English award. Apply: https://ecf.ca/student-awards/nancy-fairley-scholarship',
    'Local; IB; Old Scona',
  ];
  const entry = mapEntry(schema, row, 2, NOW);
  assert.equal(entry.category, 'Local');
  assert.deepEqual(entry.tags, ['Local', 'IB', 'Old Scona']);
  assert.equal(entry.opensDate, '2027-03-31');
  assert.equal(entry.deadlineDate, '2027-06-30');
  assert.equal(entry.effectiveStatus, 'upcoming');
  assert.equal(entry.url, 'https://ecf.ca/student-awards/nancy-fairley-scholarship');
  assert.equal(entry.awardValue, 3000);
});

test('demo sheet is internally consistent', () => {
  const demo = JSON.parse(
    fs.readFileSync(path.resolve(TEST_DIR, '../data/demo-sheet.json'), 'utf8'),
  );
  const schema = buildSchema(demo.headers);
  assert.ok(schema.fields.name, 'name column detected');
  assert.ok(schema.fields.deadline, 'deadline column detected');

  const entries = demo.rows.map((row, index) => mapEntry(schema, row, index + 2, NOW));
  assert.equal(entries.length, 35);
  assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length);

  for (const entry of entries) {
    assert.ok(entry.name && entry.name !== 'Untitled scholarship', `name for ${entry.id}`);
    assert.ok(entry.deadlineDate, `deadline for ${entry.id}`);
    assert.ok(entry.awardValue > 0, `award for ${entry.id}`);
    assert.ok(entry.signups >= 0, `signups for ${entry.id}`);
    assert.ok(['open', 'soon', 'closed', 'upcoming'].includes(entry.effectiveStatus));
  }
});
