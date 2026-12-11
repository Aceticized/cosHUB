/**
 * cosHUB — Google Form scholarship registration
 *
 * Setup:
 *   1. Open the Scholarship Database spreadsheet.
 *   2. Extensions → Apps Script, paste this file (bound to the spreadsheet).
 *   3. The existing form ID is already set in REGISTRATION_CONFIG.formId.
 *   4. Run setupRegistrationForm() once and authorize Forms, Sheets, and triggers.
 *
 * Setup does NOT create or rename form questions. It finds the existing
 * questions by keyword ("school email", "apply for", "unsubscribe"), adds an
 * @share.epsb.ca validation to the email question when possible, and installs
 * the submit trigger on that form.
 *
 * The form asks for:
 *   - School email (must end in @share.epsb.ca)
 *   - Scholarships to apply for (comma-separated)
 *   - Scholarships to unsubscribe from (comma-separated)
 *
 * On submit the script:
 *   - Rejects any email that does not end in @share.epsb.ca.
 *   - Matches each requested name against the Awards tab (case/punctuation
 *     insensitive, tolerant of partial names and small typos).
 *   - Adds the email to the matching Students row, creating the row with the
 *     canonical Awards name when it does not exist yet.
 *   - Removes the email for unsubscribe requests.
 *   - Logs every action and any unmatched name in "Registration Log".
 *
 * If a name is ambiguous or too different from anything in Awards, it is NOT
 * guessed. It is logged for manual review so a typo cannot register a student
 * for the wrong award.
 */

const REGISTRATION_CONFIG = {
  awardsSheet: 'Awards',
  studentsSheet: 'Students',
  logSheet: 'Registration Log',
  // The existing student form. Setup binds to this form and never creates or
  // renames questions; it finds them by keyword instead.
  formId: '1BcdeTCVv6_ws9NxEHLi6CUHbwTFE_2Sy0z9NU_3Hmr0',
  schoolDomain: 'share.epsb.ca',
  // Score needed before a fuzzy match is accepted (1.0 = exact).
  fuzzyThreshold: 0.78,
  // Optional: set a custom confirmation message. Leave blank to keep the
  // form's current confirmation.
  confirmationMessage: '',
  // Add an @share.epsb.ca pattern check to the email question. Only works when
  // that question is a short-answer TEXT item.
  enforceEmailOnForm: true,
  questionKeywords: {
    email: ['school email', 'email'],
    apply: ['apply for', 'apply'],
    unsubscribe: ['unsubscribe', 'remove'],
  },
};

/* -------------------------------------------------------------------------- */
/* Setup                                                                      */
/* -------------------------------------------------------------------------- */

function setupRegistrationForm() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error('Open this script from the Scholarship Database spreadsheet.');
  }

  if (
    !spreadsheet.getSheetByName(REGISTRATION_CONFIG.awardsSheet) ||
    !spreadsheet.getSheetByName(REGISTRATION_CONFIG.studentsSheet)
  ) {
    throw new Error(
      'Missing "' +
        REGISTRATION_CONFIG.awardsSheet +
        '" or "' +
        REGISTRATION_CONFIG.studentsSheet +
        '" tab in this spreadsheet.',
    );
  }

  const form = openRegistrationForm_();
  const questions = findRegistrationQuestions_(form);

  const missing = [];
  if (!questions.email) missing.push('school email');
  if (!questions.apply) missing.push('apply for');
  if (!questions.unsubscribe) missing.push('unsubscribe');
  if (missing.length > 0) {
    throw new Error(
      'The form is missing a question containing: ' +
        missing.join(', ') +
        '. Add the question or update REGISTRATION_CONFIG.questionKeywords.',
    );
  }

  if (REGISTRATION_CONFIG.enforceEmailOnForm) {
    applyEmailValidation_(questions.email);
  }

  if (REGISTRATION_CONFIG.confirmationMessage) {
    try {
      form.setConfirmationMessage(REGISTRATION_CONFIG.confirmationMessage);
    } catch (error) {
      console.warn('Could not set the confirmation message. ' + error);
    }
  }

  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i += 1) {
    if (triggers[i].getHandlerFunction() === 'handleRegistrationSubmit') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('handleRegistrationSubmit').forForm(form).onFormSubmit().create();

  PropertiesService.getScriptProperties().setProperty('REGISTRATION_FORM_ID', form.getId());
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', spreadsheet.getId());

  console.log('Registration form ready: ' + form.getTitle());
  console.log('Email question: ' + questions.email.getTitle());
  console.log('Apply question: ' + questions.apply.getTitle());
  console.log('Unsubscribe question: ' + questions.unsubscribe.getTitle());
  console.log('Share this link with students: ' + form.getPublishedUrl());
  console.log('Edit the form here: ' + form.getEditUrl());
}

function openRegistrationForm_() {
  const properties = PropertiesService.getScriptProperties();
  const formId = REGISTRATION_CONFIG.formId || properties.getProperty('REGISTRATION_FORM_ID');
  if (!formId) {
    throw new Error(
      'Set REGISTRATION_CONFIG.formId to the Google Form ID, then run setupRegistrationForm() again.',
    );
  }

  let form;
  try {
    form = FormApp.openById(formId);
  } catch (error) {
    throw new Error(
      'Could not open form ' +
        formId +
        '. Check the ID and make sure this account can edit the form. ' +
        error,
    );
  }

  properties.setProperty('REGISTRATION_FORM_ID', formId);
  return form;
}

function findRegistrationQuestions_(form) {
  const allItems = form.getItems();
  const pool = [];
  for (let i = 0; i < allItems.length; i += 1) {
    const type = allItems[i].getType();
    if (type === FormApp.ItemType.TEXT || type === FormApp.ItemType.PARAGRAPH_TEXT) {
      pool.push(allItems[i]);
    }
  }

  return {
    email: takeQuestion_(pool, REGISTRATION_CONFIG.questionKeywords.email),
    apply: takeQuestion_(pool, REGISTRATION_CONFIG.questionKeywords.apply),
    unsubscribe: takeQuestion_(pool, REGISTRATION_CONFIG.questionKeywords.unsubscribe),
  };
}

function takeQuestion_(pool, keywords) {
  for (let k = 0; k < keywords.length; k += 1) {
    for (let i = 0; i < pool.length; i += 1) {
      const title = normalizeHeader_(pool[i].getTitle());
      if (title.indexOf(keywords[k]) !== -1) {
        return pool.splice(i, 1)[0];
      }
    }
  }
  return null;
}

function buildSchoolEmailValidation_() {
  try {
    const pattern =
      '^[^@\\s]+@[Ss][Hh][Aa][Rr][Ee]\\.[Ee][Pp][Ss][Bb]\\.[Cc][Aa]$';
    const builder = FormApp.createTextValidation().requireTextMatchesPattern(pattern);
    if (typeof builder.setHelpText === 'function') {
      builder.setHelpText('Must end in @' + REGISTRATION_CONFIG.schoolDomain);
    }
    return builder.build();
  } catch (error) {
    console.warn('Could not add domain validation; falling back to email validation. ' + error);
    try {
      const builder = FormApp.createTextValidation().requireTextIsEmail();
      if (typeof builder.setHelpText === 'function') {
        builder.setHelpText('Use your @' + REGISTRATION_CONFIG.schoolDomain + ' email.');
      }
      return builder.build();
    } catch (fallbackError) {
      console.warn('Could not add any email validation; the submit handler will still check. ' + fallbackError);
      return null;
    }
  }
}

function applyEmailValidation_(item) {
  if (!item) return false;

  if (item.getType() !== FormApp.ItemType.TEXT) {
    console.warn('The email question is not a short-answer item; domain validation is handled on submit.');
    return false;
  }

  const validation = buildSchoolEmailValidation_();
  if (!validation) return false;

  try {
    // getItems() returns the generic Item type, which has no setValidation().
    item.asTextItem().setValidation(validation);
    return true;
  } catch (error) {
    console.warn('Could not set the email-domain validation on the form. ' + error);
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Form submit handler                                                        */
/* -------------------------------------------------------------------------- */

function handleRegistrationSubmit(event) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    console.error('Registration skipped: another submission is still being processed.');
    return;
  }

  try {
    const answers = readFormAnswers_(event);
    const email = String(answers.email || '').trim().toLowerCase();
    const applyNames = parseAwardList_(answers.apply);
    const unsubscribeNames = parseAwardList_(answers.unsubscribe);

    const spreadsheet = getRegistrationSpreadsheet_();
    const logSheet = getLogSheet_(spreadsheet);

    if (!isSchoolEmail_(email)) {
      logAction_(
        logSheet,
        email || '(blank)',
        'Rejected',
        '',
        '',
        'Email must end in @' + REGISTRATION_CONFIG.schoolDomain,
      );
      return;
    }

    if (applyNames.length === 0 && unsubscribeNames.length === 0) {
      logAction_(logSheet, email, 'No changes', '', '', 'No scholarship names were entered');
      return;
    }

    const summary = applyRegistrationChanges_(
      spreadsheet,
      email,
      applyNames,
      unsubscribeNames,
      logSheet,
    );
    console.log('Registration for ' + email + ': ' + JSON.stringify(summary));
  } catch (error) {
    console.error('Registration failed: ' + (error && error.stack ? error.stack : error));
    throw error;
  } finally {
    lock.releaseLock();
  }
}

function getRegistrationSpreadsheet_() {
  const properties = PropertiesService.getScriptProperties();
  const id = properties.getProperty('SPREADSHEET_ID');
  if (id) {
    try {
      return SpreadsheetApp.openById(id);
    } catch (error) {
      console.warn('Could not open spreadsheet ' + id + ': ' + error);
    }
  }

  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    properties.setProperty('SPREADSHEET_ID', active.getId());
    return active;
  }

  throw new Error(
    'Could not open the Scholarship Database spreadsheet. Run setupRegistrationForm() once from the spreadsheet.',
  );
}

function applyRegistrationChanges_(spreadsheet, email, applyNames, unsubscribeNames, logSheet) {
  const awardsSheet = spreadsheet.getSheetByName(REGISTRATION_CONFIG.awardsSheet);
  const studentsSheet = spreadsheet.getSheetByName(REGISTRATION_CONFIG.studentsSheet);
  if (!awardsSheet) throw new Error('Missing "' + REGISTRATION_CONFIG.awardsSheet + '" sheet.');
  if (!studentsSheet) throw new Error('Missing "' + REGISTRATION_CONFIG.studentsSheet + '" sheet.');

  const awardNames = readAwardNames_(awardsSheet);
  const table = readStudentTable_(studentsSheet);
  const summary = {
    added: 0,
    removed: 0,
    created: 0,
    unmatched: 0,
    ambiguous: 0,
    skipped: 0,
  };

  const resolve = function (text) {
    const match = matchAward_(text, awardNames);
    if (!match) {
      summary.unmatched += 1;
      logAction_(logSheet, email, 'Unmatched', text, '', 'No close award name in Awards');
      return null;
    }
    if (match.ambiguous) {
      summary.ambiguous += 1;
      logAction_(
        logSheet,
        email,
        'Ambiguous',
        text,
        '',
        'Could be: ' + match.candidates.map((candidate) => candidate.name).join(' | '),
      );
      return null;
    }
    return match;
  };

  // Resolve unsubscribes first. If an award is in both questions, the
  // unsubscribe wins so a student cannot be left registered by mistake.
  const removals = [];
  const removalKeys = {};
  for (let i = 0; i < unsubscribeNames.length; i += 1) {
    const match = resolve(unsubscribeNames[i]);
    if (!match) continue;
    const key = normalizeAwardName_(match.name);
    if (removalKeys[key]) continue;
    removalKeys[key] = true;
    removals.push({ text: unsubscribeNames[i], match: match });
  }

  for (let i = 0; i < applyNames.length; i += 1) {
    const text = applyNames[i];
    const match = resolve(text);
    if (!match) continue;

    if (removalKeys[normalizeAwardName_(match.name)]) {
      summary.skipped += 1;
      logAction_(logSheet, email, 'Unsubscribe wins', text, match.name, 'Listed in both questions');
      continue;
    }

    let row = table.byKey.get(normalizeAwardName_(match.name));
    if (!row) {
      row = createStudentRow_(table, match.name);
      summary.created += 1;
    }

    if (row.emails.has(email)) {
      logAction_(logSheet, email, 'Already registered', text, row.name, '');
      continue;
    }

    row.emails.add(email);
    row.dirty = true;
    summary.added += 1;
    logAction_(
      logSheet,
      email,
      'Applied',
      text,
      row.name,
      match.mode === 'exact' ? '' : 'Matched ' + Math.round(match.score * 100) + '%',
    );
  }

  for (let i = 0; i < removals.length; i += 1) {
    const removal = removals[i];
    const row = table.byKey.get(normalizeAwardName_(removal.match.name));
    if (!row) {
      logAction_(
        logSheet,
        email,
        'Not registered',
        removal.text,
        removal.match.name,
        'No Students row exists',
      );
      continue;
    }
    if (!row.emails.has(email)) {
      logAction_(logSheet, email, 'Not registered', removal.text, row.name, '');
      continue;
    }

    row.emails.delete(email);
    row.dirty = true;
    summary.removed += 1;
    logAction_(logSheet, email, 'Unsubscribed', removal.text, row.name, '');
  }

  for (let i = 0; i < table.rows.length; i += 1) {
    const row = table.rows[i];
    if (!row.dirty) continue;
    studentsSheet
      .getRange(row.rowNumber, table.emailColumn)
      .setValue(Array.from(row.emails).join(', '));
  }

  return summary;
}

function readFormAnswers_(event) {
  const answers = {};
  const responses =
    event && event.response && typeof event.response.getItemResponses === 'function'
      ? event.response.getItemResponses()
      : [];

  for (let i = 0; i < responses.length; i += 1) {
    answers[responses[i].getItem().getTitle()] = responses[i].getResponse();
  }

  // Fallback for events that only expose namedValues.
  if (Object.keys(answers).length === 0 && event && event.namedValues) {
    const titles = Object.keys(event.namedValues);
    for (let i = 0; i < titles.length; i += 1) {
      const values = event.namedValues[titles[i]];
      answers[titles[i]] = Array.isArray(values) ? values.join(', ') : values;
    }
  }

  return {
    email: pickAnswer_(answers, REGISTRATION_CONFIG.questionKeywords.email),
    apply: pickAnswer_(answers, REGISTRATION_CONFIG.questionKeywords.apply),
    unsubscribe: pickAnswer_(answers, REGISTRATION_CONFIG.questionKeywords.unsubscribe),
  };
}

function pickAnswer_(answers, keywords) {
  const entries = Object.keys(answers).map(function (title) {
    return { title: normalizeHeader_(title), value: answers[title] };
  });

  for (let k = 0; k < keywords.length; k += 1) {
    for (let i = 0; i < entries.length; i += 1) {
      if (entries[i].title.indexOf(keywords[k]) !== -1) return entries[i].value;
    }
  }
  return '';
}

/* -------------------------------------------------------------------------- */
/* Sheet reading                                                              */
/* -------------------------------------------------------------------------- */

function readAwardNames_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const lastColumn = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
  let nameColumn = 1;
  for (let i = 0; i < headers.length; i += 1) {
    const key = normalizeHeader_(headers[i]);
    if (key === 'scholarship' || key === 'name' || key === 'award' || key === 'award name') {
      nameColumn = i + 1;
      break;
    }
  }

  const values = sheet.getRange(2, nameColumn, lastRow - 1, 1).getValues();
  const names = [];
  const seen = {};
  for (let i = 0; i < values.length; i += 1) {
    const name = String(values[i][0] || '').trim();
    if (!name) continue;
    const key = normalizeAwardName_(name);
    if (!key || seen[key]) continue;
    seen[key] = true;
    names.push(name);
  }
  return names;
}

function readStudentTable_(sheet) {
  const lastRow = sheet.getLastRow();
  const lastColumn = Math.max(sheet.getLastColumn(), 2);
  const headers = lastRow >= 1 ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0] : [];

  let awardColumn = 1;
  let emailColumn = 2;
  for (let i = 0; i < headers.length; i += 1) {
    const key = normalizeHeader_(headers[i]);
    if (key === 'award' || key === 'scholarship' || key === 'name') awardColumn = i + 1;
    if (key.indexOf('email') !== -1) emailColumn = i + 1;
  }

  const rows = [];
  const byKey = new Map();
  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues();
    for (let i = 0; i < values.length; i += 1) {
      const name = String(values[i][awardColumn - 1] || '').trim();
      if (!name) continue;
      const row = {
        name: name,
        rowNumber: i + 2,
        emails: parseEmailCell_(values[i][emailColumn - 1]),
        dirty: false,
      };
      rows.push(row);
      const key = normalizeAwardName_(name);
      if (key && !byKey.has(key)) byKey.set(key, row);
    }
  }

  return {
    sheet: sheet,
    awardColumn: awardColumn,
    emailColumn: emailColumn,
    rows: rows,
    byKey: byKey,
  };
}

function createStudentRow_(table, canonicalName) {
  const rowNumber = table.sheet.getLastRow() + 1;
  table.sheet.getRange(rowNumber, table.awardColumn).setValue(canonicalName);
  table.sheet.getRange(rowNumber, table.emailColumn).setValue('');

  const row = {
    name: canonicalName,
    rowNumber: rowNumber,
    emails: new Set(),
    dirty: false,
  };
  table.rows.push(row);
  const key = normalizeAwardName_(canonicalName);
  if (key && !table.byKey.has(key)) table.byKey.set(key, row);
  return row;
}

function parseEmailCell_(value) {
  const emails = new Set();
  const parts = String(value || '').split(/[\s,;]+/);
  for (let i = 0; i < parts.length; i += 1) {
    const email = parts[i].trim().toLowerCase();
    if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) emails.add(email);
  }
  return emails;
}

function getLogSheet_(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(REGISTRATION_CONFIG.logSheet);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(REGISTRATION_CONFIG.logSheet);
    sheet.appendRow(['Timestamp', 'Email', 'Action', 'Requested', 'Matched Award', 'Note']);
    sheet.getRange(1, 1, 1, 6).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function logAction_(sheet, email, action, requested, matched, note) {
  sheet.appendRow([new Date(), email, action, requested || '', matched || '', note || '']);
}

/* -------------------------------------------------------------------------- */
/* Matching                                                                   */
/* -------------------------------------------------------------------------- */

function isSchoolEmail_(value) {
  const email = String(value || '').trim().toLowerCase();
  return /^[^\s@]+@share\.epsb\.ca$/.test(email);
}

function parseAwardList_(value) {
  const names = [];
  const seen = {};
  const parts = String(value || '').split(/[,;\n\r]+/);
  for (let i = 0; i < parts.length; i += 1) {
    const name = parts[i].replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const key = normalizeAwardName_(name) || name.toLowerCase();
    if (seen[key]) continue;
    seen[key] = true;
    names.push(name);
  }
  return names;
}

function normalizeAwardName_(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(scholarships?|awards?|bursar(?:y|ies)|grants?|programs?|contests?|the)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeHeader_(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Match one requested name against the Awards list.
 * Returns { name, score, mode }, { ambiguous: true, candidates }, or null.
 */
function matchAward_(text, awardNames) {
  const needle = normalizeAwardName_(text);
  if (!needle) return null;

  const scored = [];
  for (let i = 0; i < awardNames.length; i += 1) {
    const name = awardNames[i];
    const hay = normalizeAwardName_(name);
    if (!hay) continue;

    let score = 0;
    let mode = '';

    if (needle === hay) {
      score = 1;
      mode = 'exact';
    } else {
      const needleTokens = tokenizeAwardName_(needle);
      const hayTokens = tokenizeAwardName_(hay);

      let allInputInAward = true;
      for (let n = 0; n < needleTokens.length; n += 1) {
        if (hayTokens.indexOf(needleTokens[n]) === -1) {
          allInputInAward = false;
          break;
        }
      }

      let allAwardInInput = true;
      for (let h = 0; h < hayTokens.length; h += 1) {
        if (needleTokens.indexOf(hayTokens[h]) === -1) {
          allAwardInInput = false;
          break;
        }
      }

      if (allInputInAward && needle.length >= 3) {
        score = 0.86 + 0.14 * (needleTokens.length / hayTokens.length);
        mode = 'partial';
      } else if (allAwardInInput && hay.length >= 3) {
        score = 0.86 + 0.14 * (hayTokens.length / needleTokens.length);
        mode = 'partial';
      } else {
        const similarity =
          1 - levenshteinDistance_(needle, hay) / Math.max(needle.length, hay.length);
        if (similarity > score) {
          score = similarity;
          mode = 'fuzzy';
        }
      }
    }

    if (score > 0) scored.push({ name: name, score: score, mode: mode });
  }

  if (scored.length === 0) return null;
  scored.sort(function (a, b) {
    return b.score - a.score;
  });

  const plausible = scored.filter(function (candidate) {
    return candidate.score >= REGISTRATION_CONFIG.fuzzyThreshold;
  });
  if (plausible.length === 0) return null;

  const best = plausible[0];
  if (
    plausible.length > 1 &&
    best.score - plausible[1].score < 0.03
  ) {
    return { ambiguous: true, candidates: plausible.slice(0, 3) };
  }

  return { name: best.name, score: best.score, mode: best.mode };
}

function tokenizeAwardName_(normalized) {
  const parts = normalized.split(' ');
  const tokens = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i]) tokens.push(singularizeToken_(parts[i]));
  }
  return tokens;
}

function singularizeToken_(token) {
  if (token.length > 4 && /ies$/.test(token)) return token.slice(0, -3) + 'y';
  if (token.length > 3 && !/ss$/.test(token) && /s$/.test(token)) return token.slice(0, -1);
  return token;
}

function levenshteinDistance_(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let previous = [];
  for (let j = 0; j <= b.length; j += 1) previous[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost,
      );
    }
    previous = current;
  }
  return previous[b.length];
}
