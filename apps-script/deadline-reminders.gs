/**
 * cosHUB — daily scholarship deadline reminders
 *
 * Setup:
 *   1. Open the Scholarship Database spreadsheet.
 *   2. Extensions → Apps Script, paste this file.
 *   3. Project Settings → set time zone to America/Edmonton.
 *   4. Run setupDailyReminderTrigger() once and authorize Gmail.
 *
 * The script reads:
 *   Awards   — Scholarship | Money | AppsOpen | AppsDeadline | Description | Tags | Link
 *   Students — Award | Registered Emails
 *
 * It sends one email per student per award when the deadline is exactly
 * 30, 14, 7, 3, or 1 day away. Successful sends are logged in "Reminder Log"
 * so running the trigger twice cannot send the same reminder twice.
 */

const CONFIG = {
  awardsSheet: 'Awards',
  studentsSheet: 'Students',
  logSheet: 'Reminder Log',
  timeZone: 'America/Edmonton',
  notifyDays: [30, 14, 7, 3, 1],
  senderName: 'cosHUB Scholarship Database',
  dryRun: false,
};

function sendDeadlineReminders() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error('Open this script from the Scholarship Database spreadsheet.');
  }

  const awardsSheet = spreadsheet.getSheetByName(CONFIG.awardsSheet);
  const studentsSheet = spreadsheet.getSheetByName(CONFIG.studentsSheet);
  if (!awardsSheet || !studentsSheet) {
    throw new Error(
      'Missing sheet. Expected "' + CONFIG.awardsSheet + '" and "' + CONFIG.studentsSheet + '".',
    );
  }

  const today = todayInTimeZone_();
  const awards = readAwards_(awardsSheet);
  const studentsByAward = readStudents_(studentsSheet);
  const log = getReminderLog_(spreadsheet);
  const sentToday = log.sentTodayKeys;

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const award of awards) {
    if (!award.deadline) continue;

    const daysBefore = dayDiff_(today, award.deadline);
    if (CONFIG.notifyDays.indexOf(daysBefore) === -1) continue;

    const emails = studentsByAward.get(awardKey_(award.name)) || [];
    for (const email of emails) {
      const key = dateKey_(today) + '|' + normalize_(award.name) + '|' + email;
      if (sentToday.has(key)) {
        skipped += 1;
        continue;
      }

      if (CONFIG.dryRun) {
        console.log('[dry run] ' + email + ' | ' + award.name + ' | ' + daysBefore + ' days');
        sent += 1;
        continue;
      }

      if (MailApp.getRemainingDailyQuota() < 1) {
        console.warn('Daily email quota exhausted; stopping.');
        return;
      }

      try {
        sendReminder_(email, award, daysBefore);
        log.sheet.appendRow([new Date(), award.name, email, daysBefore]);
        sentToday.add(key);
        sent += 1;
      } catch (error) {
        failed += 1;
        console.error('Could not email ' + email + ' for ' + award.name + ': ' + error);
      }
    }
  }

  console.log(
    'Deadline reminders complete: ' + sent + ' sent, ' + skipped + ' already sent, ' + failed + ' failed.',
  );
}

function setupDailyReminderTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  for (const trigger of triggers) {
    if (trigger.getHandlerFunction() === 'sendDeadlineReminders') {
      ScriptApp.deleteTrigger(trigger);
    }
  }

  ScriptApp.newTrigger('sendDeadlineReminders').timeBased().atHour(10).everyDays(1).create();
  console.log(
    'Daily trigger installed for ~10:00 ' +
      CONFIG.timeZone +
      '. Set the Apps Script project time zone to America/Edmonton.',
  );
}

function previewDeadlineReminders() {
  CONFIG.dryRun = true;
  try {
    sendDeadlineReminders();
  } finally {
    CONFIG.dryRun = false;
  }
}

function readAwards_(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  const headers = values[0].map(normalize_);
  const nameIndex = findHeader_(headers, ['scholarship', 'name', 'award name']);
  const deadlineIndex = findHeader_(headers, ['appsdeadline', 'deadline', 'due date', 'due']);
  const moneyIndex = findHeader_(headers, ['money', 'award', 'amount']);
  const descriptionIndex = findHeader_(headers, ['description', 'summary', 'notes']);
  const linkIndex = findHeader_(headers, ['link', 'url', 'apply link']);

  if (nameIndex === -1 || deadlineIndex === -1) {
    throw new Error('Awards needs Scholarship and AppsDeadline columns.');
  }

  const awards = [];
  for (let row = 1; row < values.length; row += 1) {
    const name = String(values[row][nameIndex] || '').trim();
    if (!name) continue;

    const description = descriptionIndex === -1 ? '' : String(values[row][descriptionIndex] || '');
    const rawLink = linkIndex === -1 ? '' : String(values[row][linkIndex] || '').trim();
    const link = rawLink || extractUrl_(description);

    awards.push({
      name: name,
      deadline: toDateOnly_(values[row][deadlineIndex]),
      money: moneyIndex === -1 ? '' : String(values[row][moneyIndex] || '').trim(),
      description: description.replace(/\s*Apply:\s*https?:\/\/\S+/i, '').trim(),
      link: link,
    });
  }
  return awards;
}

function readStudents_(sheet) {
  const values = sheet.getDataRange().getValues();
  const byAward = new Map();
  if (values.length < 2) return byAward;

  const headers = values[0].map(normalize_);
  const awardIndex = findHeader_(headers, ['award', 'scholarship', 'name']);
  const emailIndex = findHeader_(headers, ['registered emails', 'email', 'emails']);

  if (awardIndex === -1 || emailIndex === -1) {
    throw new Error('Students needs Award and Registered Emails columns.');
  }

  for (let row = 1; row < values.length; row += 1) {
    const awardName = awardKey_(values[row][awardIndex]);
    if (!awardName) continue;

    const rawEmails = String(values[row][emailIndex] || '');
    const emails = rawEmails
      .split(/[\s,;]+/)
      .map((email) => email.trim().toLowerCase())
      .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));

    if (emails.length === 0) continue;
    if (!byAward.has(awardName)) byAward.set(awardName, new Set());
    emails.forEach((email) => byAward.get(awardName).add(email));
  }

  const result = new Map();
  for (const [award, emails] of byAward) {
    result.set(award, Array.from(emails));
  }
  return result;
}

function sendReminder_(email, award, daysBefore) {
  const deadlineText = formatDate_(award.deadline);
  const dayWord = daysBefore === 1 ? 'day' : 'days';
  const subject = 'Reminder: ' + award.name + ' closes in ' + daysBefore + ' ' + dayWord;
  const link = award.link || '';

  const lines = [
    'Hi,',
    '',
    'This is a reminder that the ' + award.name + ' deadline is ' + deadlineText + '.',
    'That is ' + daysBefore + ' ' + dayWord + ' away.',
    '',
  ];

  if (award.money) lines.push('Award: ' + award.money);
  if (award.description) lines.push('', award.description);
  if (link) lines.push('', 'Apply / details: ' + link);
  lines.push(
    '',
    'Please confirm the deadline and requirements on the provider page before applying.',
    '',
    '— cosHUB Scholarship Database',
  );

  const htmlParts = [
    '<div style="font-family:Arial,Helvetica,sans-serif;color:#123b34;max-width:600px;line-height:1.55;">',
    '<p style="margin:0 0 12px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#338475;">cosHUB deadline reminder</p>',
    '<h2 style="margin:0 0 8px;font-size:22px;line-height:1.25;color:#0b2f29;">' + escapeHtml_(award.name) + '</h2>',
    '<p style="margin:0 0 12px;color:#4c6b64;">Due ' + escapeHtml_(deadlineText) + ' — ' + daysBefore + ' ' + dayWord + ' away.</p>',
    '<table style="border-collapse:collapse;width:100%;margin:0 0 16px;">',
    '<tr><td style="padding:8px 0;border-top:1px solid #d9e9e4;font-size:12px;color:#6a857e;width:28%;">Award</td><td style="padding:8px 0;border-top:1px solid #d9e9e4;font-size:14px;">' + escapeHtml_(award.money || 'See listing') + '</td></tr>',
    '<tr><td style="padding:8px 0;border-top:1px solid #d9e9e4;font-size:12px;color:#6a857e;">Deadline</td><td style="padding:8px 0;border-top:1px solid #d9e9e4;font-size:14px;">' + escapeHtml_(deadlineText) + '</td></tr>',
    '</table>',
  ];

  if (award.description) {
    htmlParts.push('<p style="margin:0 0 16px;font-size:14px;">' + escapeHtml_(award.description) + '</p>');
  }

  if (link) {
    htmlParts.push(
      '<p style="margin:0 0 16px;"><a href="' + escapeHtml_(link) + '" style="display:inline-block;background:#338475;color:#edf9f4;padding:10px 14px;text-decoration:none;font-size:12px;letter-spacing:.08em;text-transform:uppercase;">Open application</a></p>',
    );
  }

  htmlParts.push(
    '<p style="margin:0;font-size:11px;color:#6a857e;">Confirm details on the provider page. You are receiving this because your email is registered for this award in the cosHUB database.</p>',
    '</div>',
  );

  MailApp.sendEmail({
    to: email,
    subject: subject,
    body: lines.join('\n'),
    htmlBody: htmlParts.join(''),
    name: CONFIG.senderName,
  });
}

function getReminderLog_(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(CONFIG.logSheet);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(CONFIG.logSheet);
    sheet.appendRow(['Sent At', 'Award', 'Email', 'Days Before']);
    sheet.getRange(1, 1, 1, 4).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }

  const values = sheet.getDataRange().getValues();
  const todayKey = dateKey_(todayInTimeZone_());
  const sentTodayKeys = new Set();

  for (let row = 1; row < values.length; row += 1) {
    const sentAt = values[row][0];
    if (!sentAt) continue;
    if (dateKeyFromDate_(sentAt) !== todayKey) continue;
    sentTodayKeys.add(
      todayKey + '|' + normalize_(values[row][1]) + '|' + String(values[row][2] || '').toLowerCase(),
    );
  }

  return { sheet: sheet, sentTodayKeys: sentTodayKeys };
}

function findHeader_(headers, candidates) {
  for (const candidate of candidates) {
    const index = headers.indexOf(candidate);
    if (index !== -1) return index;
  }
  for (const candidate of candidates) {
    const index = headers.findIndex((header) => header.indexOf(candidate) !== -1);
    if (index !== -1) return index;
  }
  return -1;
}

function normalize_(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function awardKey_(value) {
  return normalize_(value)
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/s$/, '');
}

function todayInTimeZone_() {
  const text = Utilities.formatDate(new Date(), CONFIG.timeZone, 'yyyy-MM-dd');
  return dateFromKey_(text);
}

function dateFromKey_(key) {
  const parts = String(key).split('-').map(Number);
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
}

function dateKey_(date) {
  return Utilities.formatDate(date, 'UTC', 'yyyy-MM-dd');
}

function dateKeyFromDate_(date) {
  return Utilities.formatDate(new Date(date), CONFIG.timeZone, 'yyyy-MM-dd');
}

function toDateOnly_(value) {
  if (!value) return null;
  if (value instanceof Date && !isNaN(value.getTime())) {
    return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
  }

  const text = String(value).trim();
  if (!text) return null;

  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));

  match = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (match) {
    let year = Number(match[3]);
    if (year < 100) year += year > 70 ? 1900 : 2000;
    return new Date(Date.UTC(year, Number(match[1]) - 1, Number(match[2])));
  }

  const parsed = new Date(text);
  if (!isNaN(parsed.getTime())) {
    return new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
  }
  return null;
}

function dayDiff_(today, deadline) {
  return Math.round((deadline.getTime() - today.getTime()) / 86400000);
}

function formatDate_(date) {
  return Utilities.formatDate(date, 'UTC', 'MMMM d, yyyy');
}

function extractUrl_(text) {
  const match = String(text || '').match(/https?:\/\/[^\s<>"')]+/i);
  return match ? match[0].replace(/[.,;]+$/, '') : '';
}

function escapeHtml_(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
