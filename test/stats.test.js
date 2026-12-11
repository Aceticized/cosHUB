import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSchema, mapEntry, todayISO } from '../server/mapping.js';
import { computeStats } from '../server/stats.js';

const NOW = new Date(2026, 11, 10, 12, 0, 0); // Dec 10, 2026 (local)

const headers = ['Scholarship', 'Type', 'Award', 'Deadline', 'Status', 'Sign-Ups'];
const rows = [
  ['Soon STEM Award', 'STEM', '$1,000', '2026-12-15', 'Open', '10'],
  ['Month-End Merit Award', 'Merit', '$5,000', '2026-12-31', 'Open', '50'],
  ['January STEM Award', 'STEM', '$2,000', '2027-01-15', 'Open', '30'],
  ['Closed Need Award', 'Need-Based', '$3,000', '2026-12-01', 'Open', '5'],
  ['Rolling Arts Award', 'Arts', 'Full tuition', '', '', '0'],
];

function entriesFor(now = NOW) {
  const schema = buildSchema(headers);
  return rows.map((row, index) => mapEntry(schema, row, index + 2, now));
}

test('computeStats aggregates totals, deadlines, and categories', () => {
  const stats = computeStats(entriesFor(), NOW);

  assert.equal(stats.today, todayISO(NOW));
  assert.equal(stats.totals.entries, 5);
  assert.equal(stats.totals.active, 4);
  assert.equal(stats.totals.open, 3);
  assert.equal(stats.totals.soon, 1);
  assert.equal(stats.totals.upcoming, 0);
  assert.equal(stats.totals.closed, 1);
  assert.equal(stats.totals.totalAward, 11000);
  assert.equal(stats.totals.averageAward, 2750);
  assert.equal(stats.totals.signups, 95);
  assert.equal(stats.totals.categories, 4);
  assert.equal(stats.totals.dueThisMonth, 2);
  assert.equal(stats.totals.dueNext30, 2);
});

test('computeStats ranks sign-ups and categories', () => {
  const stats = computeStats(entriesFor(), NOW);

  assert.equal(stats.topSignups[0].name, 'Month-End Merit Award');
  assert.equal(stats.topSignups[0].signups, 50);
  assert.deepEqual(
    stats.byCategory.map((category) => category.category),
    ['Merit', 'STEM', 'Need-Based', 'Arts'],
  );
  assert.equal(stats.byCategory[1].signups, 40);
  assert.equal(stats.largestAwards[0].awardValue, 5000);
});

test('computeStats builds six future-facing month buckets from the current month', () => {
  const stats = computeStats(entriesFor(), NOW);
  assert.equal(stats.months.length, 6);
  assert.equal(stats.months[0].key, '2026-12');
  assert.equal(stats.months[0].count, 2); // the past Dec 1 deadline is excluded
  assert.equal(stats.months[1].key, '2027-01');
  assert.equal(stats.months[1].count, 1);
  assert.equal(stats.months[5].key, '2027-05');
});

test('computeStats lists deadlines in ascending order with days remaining', () => {
  const stats = computeStats(entriesFor(), NOW);
  assert.deepEqual(
    stats.dueThisMonthList.map((entry) => entry.name),
    ['Soon STEM Award', 'Month-End Merit Award'],
  );
  assert.equal(stats.dueThisMonthList[0].daysUntil, 5);
  assert.equal(stats.dueThisMonthList[1].daysUntil, 21);
  assert.equal(stats.nextDeadline.name, 'Soon STEM Award');
  assert.equal(stats.nextDeadline.daysUntil, 5);
});

test('computeStats handles an empty dataset without throwing', () => {
  const stats = computeStats([], NOW);
  assert.equal(stats.totals.entries, 0);
  assert.equal(stats.totals.totalAward, 0);
  assert.deepEqual(stats.topSignups, []);
  assert.deepEqual(stats.dueThisMonthList, []);
  assert.equal(stats.months.length, 6);
});
