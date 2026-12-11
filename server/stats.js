import {
  addDaysISO,
  daysBetween,
  monthKey,
  monthLabel,
  todayISO,
} from './mapping.js';

function summarize(entry) {
  return {
    id: entry.id,
    name: entry.name,
    category: entry.category,
    award: entry.award,
    awardValue: entry.awardValue,
    deadlineDate: entry.deadlineDate,
    effectiveStatus: entry.effectiveStatus,
    signups: entry.signups,
    url: entry.url,
  };
}

function buildMonths(now, count) {
  const months = [];
  for (let i = 0; i < count; i += 1) {
    const date = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    months.push({
      key,
      label: monthLabel(key),
      year: date.getFullYear(),
      count: 0,
    });
  }
  return months;
}

export function computeStats(entries = [], now = new Date()) {
  const today = todayISO(now);
  const currentMonth = today.slice(0, 7);
  const horizon = addDaysISO(today, 30);

  const active = entries.filter((entry) => entry.effectiveStatus !== 'closed');
  const dueThisMonth = entries
    .filter((entry) => entry.deadlineDate && monthKey(entry.deadlineDate) === currentMonth && entry.deadlineDate >= today)
    .sort((a, b) => a.deadlineDate.localeCompare(b.deadlineDate));
  const dueNext30 = entries
    .filter((entry) => {
      if (!entry.deadlineDate) return false;
      return entry.deadlineDate >= today && entry.deadlineDate <= horizon;
    })
    .sort((a, b) => a.deadlineDate.localeCompare(b.deadlineDate));

  const totalAward = entries.reduce((sum, entry) => sum + (entry.awardValue ?? 0), 0);
  const totalSignups = entries.reduce((sum, entry) => sum + (entry.signups ?? 0), 0);
  const awarded = entries.filter((entry) => Number.isFinite(entry.awardValue) && entry.awardValue > 0);
  const futureDeadlines = entries
    .filter((entry) => entry.deadlineDate && entry.deadlineDate >= today)
    .sort((a, b) => a.deadlineDate.localeCompare(b.deadlineDate));

  const categoryMap = new Map();
  for (const entry of entries) {
    const key = entry.category || 'Uncategorized';
    if (!categoryMap.has(key)) {
      categoryMap.set(key, { category: key, count: 0, signups: 0, award: 0 });
    }
    const bucket = categoryMap.get(key);
    bucket.count += 1;
    bucket.signups += entry.signups ?? 0;
    bucket.award += entry.awardValue ?? 0;
  }

  const statusMap = new Map();
  for (const entry of entries) {
    const key = entry.effectiveStatus || 'open';
    statusMap.set(key, (statusMap.get(key) ?? 0) + 1);
  }

  const months = buildMonths(now, 6);
  const monthIndex = new Map(months.map((month) => [month.key, month]));
  for (const entry of entries) {
    if (!entry.deadlineDate || entry.deadlineDate < today) continue;
    const bucket = monthIndex.get(monthKey(entry.deadlineDate));
    if (bucket) bucket.count += 1;
  }

  return {
    generatedAt: new Date().toISOString(),
    today,
    totals: {
      entries: entries.length,
      active: active.length,
      open: entries.filter((entry) => entry.effectiveStatus === 'open').length,
      soon: entries.filter((entry) => entry.effectiveStatus === 'soon').length,
      upcoming: entries.filter((entry) => entry.effectiveStatus === 'upcoming').length,
      closed: entries.filter((entry) => entry.effectiveStatus === 'closed').length,
      dueThisMonth: dueThisMonth.length,
      dueNext30: dueNext30.length,
      totalAward,
      signups: totalSignups,
      averageAward: awarded.length
        ? Math.round(awarded.reduce((sum, entry) => sum + entry.awardValue, 0) / awarded.length)
        : 0,
      categories: categoryMap.size,
    },
    byCategory: [...categoryMap.values()]
      .sort((a, b) => b.signups - a.signups || b.count - a.count)
      .slice(0, 8),
    byStatus: [...statusMap.entries()].map(([status, count]) => ({ status, count })),
    months,
    nextDeadline: futureDeadlines[0]
      ? {
          ...summarize(futureDeadlines[0]),
          daysUntil: daysBetween(today, futureDeadlines[0].deadlineDate),
        }
      : null,
    dueThisMonthList: dueThisMonth.slice(0, 6).map((entry) => ({
      ...summarize(entry),
      daysUntil: daysBetween(today, entry.deadlineDate),
    })),
    dueNext30List: dueNext30.slice(0, 8).map((entry) => ({
      ...summarize(entry),
      daysUntil: daysBetween(today, entry.deadlineDate),
    })),
    topSignups: [...entries]
      .filter((entry) => (entry.signups ?? 0) > 0)
      .sort((a, b) => b.signups - a.signups)
      .slice(0, 6)
      .map(summarize),
    largestAwards: [...entries]
      .filter((entry) => Number.isFinite(entry.awardValue) && entry.awardValue > 0)
      .sort((a, b) => b.awardValue - a.awardValue)
      .slice(0, 5)
      .map(summarize),
  };
}
