import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeResearch } from '../server/updater.js';

const entry = {
  name: 'Example Scholarship',
  award: 'Up to $2,500',
  opensDate: null,
  deadlineDate: '2027-03-01',
  description: 'Old description. Apply: https://old.example.org',
  url: 'https://old.example.org',
};

function research(parsed, sources = []) {
  return { parsed: { confidence: 0.8, notes: '', applyUrl: '', ...parsed }, sources };
}

test('mergeResearch only proposes fields that changed and were found', () => {
  const result = mergeResearch(
    entry,
    research({
      money: '$5,000',
      appsOpen: '2027-01-01',
      appsDeadline: null,
      description: 'New factual description.',
      applyUrl: 'https://new.example.org',
    }),
  );

  assert.equal(result.updated, true);
  assert.equal(result.changes.award, '$5,000');
  assert.equal(result.changes.opens, '2027-01-01');
  assert.equal('deadline' in result.changes, false);
  assert.equal(result.changes.description, 'New factual description. Apply: https://new.example.org');
});

test('mergeResearch keeps the existing deadline and URL when Gemma omits them', () => {
  const result = mergeResearch(
    entry,
    research({
      money: null,
      appsOpen: null,
      appsDeadline: null,
      description: null,
      applyUrl: '',
    }),
  );

  assert.equal(result.updated, false);
  assert.deepEqual(result.changes, {});
});

test('mergeResearch does not duplicate the Apply link', () => {
  const result = mergeResearch(
    entry,
    research({
      description: 'Better description.',
      applyUrl: 'https://old.example.org',
    }),
  );

  assert.equal(result.changes.description, 'Better description. Apply: https://old.example.org');
});

test('mergeResearch can clear a stale URL by replacing the description', () => {
  const result = mergeResearch(
    { ...entry, url: '' },
    research({ description: 'Description without a link.' }),
  );
  assert.equal(result.changes.description, 'Description without a link.');
});

test('mergeResearch writes to a separate Link column when the sheet has one', () => {
  const result = mergeResearch(
    entry,
    research({
      description: 'Updated facts.',
      applyUrl: 'https://new.example.org',
    }),
    { hasUrlColumn: true },
  );

  assert.equal(result.changes.url, 'https://new.example.org');
  assert.equal(result.changes.description, 'Updated facts.');
  assert.equal(result.changes.description.includes('Apply:'), false);
});
