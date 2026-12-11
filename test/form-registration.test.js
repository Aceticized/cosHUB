import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(
  new URL('../apps-script/form-registration.gs', import.meta.url),
  'utf8',
);

const sandbox = {
  console: { log() {}, warn() {}, error() {} },
  FormApp: {
    ItemType: {
      TEXT: 'TEXT',
      PARAGRAPH_TEXT: 'PARAGRAPH_TEXT',
    },
    createTextValidation: () => {
      const builder = {
        requireTextMatchesPattern() {
          return builder;
        },
        requireTextIsEmail() {
          return builder;
        },
        setHelpText() {
          return builder;
        },
        build() {
          return { domain: true };
        },
      };
      return builder;
    },
  },
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'form-registration.gs' });

const {
  applyEmailValidation_,
  applyRegistrationChanges_,
  findRegistrationQuestions_,
  isSchoolEmail_,
  matchAward_,
  normalizeAwardName_,
  normalizeHeader_,
  parseAwardList_,
  readFormAnswers_,
} = sandbox;

const REAL_TITLES = {
  email: 'What is your school email? (MUST end in @share.epsb.ca)',
  apply:
    'What scholarships would you like to apply for? Separate multiple with a comma (e.g. Loran Award, Schulich Scholarship)',
  unsubscribe:
    'What scholarships would you like to unsubscribe from?  Separate multiple with a comma (e.g. Loran Award, Schulich Scholarship)',
};

class FakeSheet {
  constructor(name, values) {
    this.name = name;
    this.values = values.map((row) => row.slice());
  }

  getLastRow() {
    return this.values.length;
  }

  getLastColumn() {
    return this.values.reduce((max, row) => Math.max(max, row.length), 0);
  }

  getRange(row, col, numRows = 1, numCols = 1) {
    const sheet = this;
    return {
      getValues() {
        const out = [];
        for (let r = 0; r < numRows; r += 1) {
          const rowValues = [];
          for (let c = 0; c < numCols; c += 1) {
            const rowData = sheet.values[row - 1 + r] || [];
            rowValues.push(rowData[col - 1 + c] ?? '');
          }
          out.push(rowValues);
        }
        return out;
      },
      setValue(value) {
        while (sheet.values.length < row) sheet.values.push([]);
        const target = sheet.values[row - 1];
        while (target.length < col) target.push('');
        target[col - 1] = value;
        return this;
      },
      setFontWeight() {
        return this;
      },
    };
  }

  appendRow(values) {
    this.values.push(values.slice());
  }

  setFrozenRows() {}
}

function makeSpreadsheet(sheets) {
  return {
    getSheetByName(name) {
      return sheets.find((sheet) => sheet.name === name) || null;
    },
    insertSheet(name) {
      const sheet = new FakeSheet(name, []);
      sheets.push(sheet);
      return sheet;
    },
  };
}

const awards = [
  'Schulich Leader Scholarships',
  'Loran Scholars Foundation Award',
  'Terry Fox Humanitarian Award',
  'University of Alberta Entrance Scholarship Application',
  'University of Alberta Academic Excellence Scholarship',
  'Edmonton Community Foundation Hilltop Awards & Bursaries',
  'Ben Sauvé Artstrek Bursary',
  'UBC Centennial Scholars Entrance Award',
  "University of Waterloo President's Scholarship of Distinction",
];

test('school email must be on the share.epsb.ca domain', () => {
  assert.equal(isSchoolEmail_('Student@Share.EPSB.ca'), true);
  assert.equal(isSchoolEmail_('  student@share.epsb.ca  '), true);
  assert.equal(isSchoolEmail_('student@gmail.com'), false);
  assert.equal(isSchoolEmail_('student@epsb.ca'), false);
  assert.equal(isSchoolEmail_('student@share.epsb.ca.evil.com'), false);
  assert.equal(isSchoolEmail_(''), false);
});

test('reads answers from the real form question titles', () => {
  const response = (title, value) => ({
    getItem: () => ({ getTitle: () => title }),
    getResponse: () => value,
  });

  const answers = readFormAnswers_({
    response: {
      getItemResponses: () => [
        response(REAL_TITLES.email, 'Student@Share.EPSB.ca'),
        response(REAL_TITLES.apply, 'Loran Award, Schulich Scholarship'),
        response(REAL_TITLES.unsubscribe, 'Terry Fox'),
      ],
    },
  });

  assert.equal(answers.email, 'Student@Share.EPSB.ca');
  assert.equal(answers.apply, 'Loran Award, Schulich Scholarship');
  assert.equal(answers.unsubscribe, 'Terry Fox');
});

test('reads answers from a spreadsheet namedValues event', () => {
  const answers = readFormAnswers_({
    namedValues: {
      [REAL_TITLES.email]: ['student@share.epsb.ca'],
      [REAL_TITLES.apply]: ['Loran Award'],
      [REAL_TITLES.unsubscribe]: [''],
    },
  });

  assert.equal(answers.email, 'student@share.epsb.ca');
  assert.equal(answers.apply, 'Loran Award');
  assert.equal(answers.unsubscribe, '');
});

test('setup resolves the real form questions by keyword, in any order', () => {
  const items = [
    { getTitle: () => REAL_TITLES.unsubscribe, getType: () => 'TEXT' },
    { getTitle: () => REAL_TITLES.email, getType: () => 'TEXT' },
    { getTitle: () => REAL_TITLES.apply, getType: () => 'PARAGRAPH_TEXT' },
  ];
  const questions = findRegistrationQuestions_({ getItems: () => items });

  assert.equal(questions.email.getTitle(), REAL_TITLES.email);
  assert.equal(questions.apply.getTitle(), REAL_TITLES.apply);
  assert.equal(questions.unsubscribe.getTitle(), REAL_TITLES.unsubscribe);
});

test('applies email validation through asTextItem()', () => {
  let applied = null;
  const item = {
    getType: () => 'TEXT',
    asTextItem: () => ({
      setValidation: (validation) => {
        applied = validation;
      },
    }),
  };

  assert.equal(applyEmailValidation_(item), true);
  assert.equal(applied.domain, true);
});

test('skips form validation when the email question is not a short answer', () => {
  let cast = false;
  const item = {
    getType: () => 'PARAGRAPH_TEXT',
    asTextItem: () => {
      cast = true;
      return { setValidation() {} };
    },
  };

  assert.equal(applyEmailValidation_(item), false);
  assert.equal(cast, false);
});

test('award list accepts commas, semicolons, newlines, and deduplicates', () => {
  const parsed = parseAwardList_(
    'Loran Award, Schulich Scholarship; loran award\nTerry Fox Humanitarian Award',
  );
  assert.deepEqual(Array.from(parsed), [
    'Loran Award',
    'Schulich Scholarship',
    'Terry Fox Humanitarian Award',
  ]);
});

test('normalization ignores case, punctuation, ampersands, and generic words', () => {
  assert.equal(normalizeAwardName_('Schulich Leader Scholarships'), 'schulich leader');
  assert.equal(
    normalizeAwardName_('Edmonton Community Foundation Hilltop Awards & Bursaries'),
    'edmonton community foundation hilltop and',
  );
  assert.equal(
    normalizeAwardName_("The King's University Competitive Awards"),
    'kings university competitive',
  );
  assert.equal(normalizeHeader_('What is your school email? (MUST end in @share.epsb.ca)'), 'what is your school email must end in share epsb ca');
});

test('exact and punctuation-variant names match the canonical award', () => {
  assert.equal(matchAward_('terry fox humanitarian award', awards).name, 'Terry Fox Humanitarian Award');
  assert.equal(
    matchAward_('EDMONTON COMMUNITY FOUNDATION HILLTOP AWARDS AND BURSARIES', awards).name,
    'Edmonton Community Foundation Hilltop Awards & Bursaries',
  );
  assert.equal(matchAward_('Ben Sauve Artstrek Bursary', awards).name, 'Ben Sauvé Artstrek Bursary');
});

test('partial names match, so students can omit award/bursary words', () => {
  assert.equal(
    matchAward_('Schulich Scholarship', awards).name,
    'Schulich Leader Scholarships',
  );
  assert.equal(
    matchAward_('Loran Award', awards).name,
    'Loran Scholars Foundation Award',
  );
  assert.equal(
    matchAward_('Terry Fox', awards).name,
    'Terry Fox Humanitarian Award',
  );
});

test('small typos still match via fuzzy scoring', () => {
  assert.equal(
    matchAward_('Terry Fox Humanitarian Scholorship', awards).name,
    'Terry Fox Humanitarian Award',
  );
  assert.equal(
    matchAward_('Schulich Leader Scholorship', awards).name,
    'Schulich Leader Scholarships',
  );
});

test('acronyms and singular/plural token variants match', () => {
  assert.equal(matchAward_('UBC', awards).name, 'UBC Centennial Scholars Entrance Award');
  assert.equal(
    matchAward_('Waterloo President', awards).name,
    "University of Waterloo President's Scholarship of Distinction",
  );
});

test('ambiguous names are not guessed', () => {
  const result = matchAward_('University of Alberta', awards);
  assert.equal(result.ambiguous, true);
  assert.ok(result.candidates.length >= 2);
  assert.ok(result.candidates.some((candidate) => candidate.name.includes('Entrance')));
  assert.ok(result.candidates.some((candidate) => candidate.name.includes('Academic Excellence')));
  assert.ok(result.candidates.every((candidate) => candidate.name.includes('University of Alberta')));
});

test('unrelated names return null instead of a wrong award', () => {
  assert.equal(matchAward_('Totally Different Thing', awards), null);
  assert.equal(matchAward_('', awards), null);
});

test('registration adds emails, creates a missing Students row, and unsubscribes', () => {
  const awardsSheet = new FakeSheet('Awards', [
    ['Scholarship', 'Money'],
    ['Schulich Leader Scholarships', ''],
    ['Loran Scholars Foundation Award', ''],
    ['Terry Fox Humanitarian Award', ''],
  ]);
  const studentsSheet = new FakeSheet('Students', [
    ['Award', 'Registered Emails'],
    ['Schulich Leader Scholarship', 'old@share.epsb.ca'],
    ['Loran Scholars Foundation Award', 'student@share.epsb.ca, keep@share.epsb.ca'],
  ]);
  const logSheet = new FakeSheet('Registration Log', [
    ['Timestamp', 'Email', 'Action', 'Requested', 'Matched Award', 'Note'],
  ]);
  const spreadsheet = makeSpreadsheet([awardsSheet, studentsSheet, logSheet]);

  const summary = applyRegistrationChanges_(
    spreadsheet,
    'student@share.epsb.ca',
    ['Schulich Scholarship', 'Terry Fox'],
    ['Loran Award'],
    logSheet,
  );

  assert.equal(summary.added, 2);
  assert.equal(summary.created, 1);
  assert.equal(summary.removed, 1);
  assert.equal(summary.unmatched, 0);

  // Existing Schulich row gained the email; the old one stayed.
  assert.equal(studentsSheet.values[1][0], 'Schulich Leader Scholarship');
  assert.equal(studentsSheet.values[1][1], 'old@share.epsb.ca, student@share.epsb.ca');

  // Terry Fox had no Students row, so it was created with the Awards name.
  assert.equal(studentsSheet.values[3][0], 'Terry Fox Humanitarian Award');
  assert.equal(studentsSheet.values[3][1], 'student@share.epsb.ca');

  // Unsubscribe removed only the requested email from Loran.
  assert.equal(studentsSheet.values[2][1], 'keep@share.epsb.ca');

  const actions = logSheet.values.slice(1).map((row) => row[2]);
  assert.ok(actions.includes('Applied'));
  assert.ok(actions.includes('Unsubscribed'));
});

test('an award listed in both questions is treated as an unsubscribe', () => {
  const awardsSheet = new FakeSheet('Awards', [
    ['Scholarship'],
    ['Terry Fox Humanitarian Award'],
  ]);
  const studentsSheet = new FakeSheet('Students', [
    ['Award', 'Registered Emails'],
    ['Terry Fox Humanitarian Award', 'student@share.epsb.ca'],
  ]);
  const logSheet = new FakeSheet('Registration Log', [
    ['Timestamp', 'Email', 'Action', 'Requested', 'Matched Award', 'Note'],
  ]);
  const spreadsheet = makeSpreadsheet([awardsSheet, studentsSheet, logSheet]);

  const summary = applyRegistrationChanges_(
    spreadsheet,
    'student@share.epsb.ca',
    ['Terry Fox'],
    ['Terry Fox Humanitarian Award'],
    logSheet,
  );

  assert.equal(summary.added, 0);
  assert.equal(summary.removed, 1);
  assert.equal(studentsSheet.values[1][1], '');
});
