import test from 'node:test';
import assert from 'node:assert/strict';
import { countSignups } from '../server/store.js';

test('countSignups counts unique registered emails per award', () => {
  const counts = countSignups([
    ['Award', 'Registered Emails'],
    ['Schulich Leader Scholarship', 'a@example.com'],
    ['Schulich Leader Scholarship', 'b@example.com'],
    ['Schulich Leader Scholarship', 'a@example.com'],
    ['Nancy Fairley Scholarship', 'c@example.com'],
    ['Nancy Fairley Scholarship', ''],
    ['Unrelated Row', 'd@example.com'],
    ['', 'e@example.com'],
  ]);

  assert.equal(counts.get('schulich leader scholarship'), 2);
  assert.equal(counts.get('nancy fairley scholarship'), 1);
  assert.equal(counts.get('unrelated row'), 1);
  assert.equal(counts.size, 3);
});

test('countSignups supports multiple comma-separated emails and no email column', () => {
  const withEmails = countSignups([
    ['Scholarship', 'Emails'],
    ['Award A', 'a@example.com, b@example.com'],
  ]);
  assert.equal(withEmails.get('award a'), 2);

  const withoutEmails = countSignups([
    ['Award', 'Notes'],
    ['Award B', 'x'],
    ['Award B', 'y'],
  ]);
  assert.equal(withoutEmails.get('award b'), 2);
});
