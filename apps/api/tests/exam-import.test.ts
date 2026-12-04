import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildImportTemplate,
  parseExamImportText,
  parseTrueFalseAnswer,
} from '../src/services/examImport';

test('parses an MCQ with correct option, explanation and points', () => {
  const preview = parseExamImportText(
    [
      '1. [MCQ] What is the capital of Egypt?',
      'A) Cairo*',
      'B) Giza',
      'E: Cairo is the capital.',
      'P: 2',
    ].join('\n'),
    'MCQ',
  );

  assert.deepEqual(preview, {
    questions: [
      {
        row: 1,
        type: 'MCQ',
        prompt: 'What is the capital of Egypt?',
        explanation: 'Cairo is the capital.',
        points: 2,
        sortOrder: 0,
        options: [
          { text: 'Cairo', isCorrect: true, sortOrder: 0 },
          { text: 'Giza', isCorrect: false, sortOrder: 1 },
        ],
      },
    ],
    warnings: [],
    issues: [],
  });
});

test('parses TRUE_FALSE answers and synthesizes the two Arabic options', () => {
  const truePreview = parseExamImportText(['2. [TF] The sky is blue.', 'A: True'].join('\n'), 'MCQ');
  assert.deepEqual(truePreview.questions, [
    {
      row: 2,
      type: 'TRUE_FALSE',
      prompt: 'The sky is blue.',
      points: 1,
      sortOrder: 0,
      options: [
        { text: 'صح', isCorrect: true, sortOrder: 0 },
        { text: 'خطأ', isCorrect: false, sortOrder: 1 },
      ],
    },
  ]);

  const falsePreview = parseExamImportText(
    ['2. [TF] The sky is blue.', 'A: False'].join('\n'),
    'MCQ',
  );
  assert.deepEqual(falsePreview.questions[0].options, [
    { text: 'صح', isCorrect: false, sortOrder: 0 },
    { text: 'خطأ', isCorrect: true, sortOrder: 1 },
  ]);
});

test('parses MULTIPLE_SELECT with two correct options', () => {
  const preview = parseExamImportText(
    [
      '1. [MS] Select the prime numbers.',
      'A) 2*',
      'B) 4',
      'C) 5*',
    ].join('\n'),
    'MCQ',
  );

  assert.equal(preview.issues.length, 0);
  assert.deepEqual(preview.questions[0].options, [
    { text: '2', isCorrect: true, sortOrder: 0 },
    { text: '4', isCorrect: false, sortOrder: 1 },
    { text: '5', isCorrect: true, sortOrder: 2 },
  ]);
});

test('parses SHORT_ANSWER expected answer with alternatives', () => {
  const preview = parseExamImportText(
    ['1. [SA] What is the capital of Egypt?', 'A: Cairo | القاهرة'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.questions[0].type, 'SHORT_ANSWER');
  assert.equal(preview.questions[0].expectedAnswer, 'Cairo | القاهرة');
  assert.deepEqual(preview.questions[0].options, []);
});

test('uses the default type when no type tag is present', () => {
  const preview = parseExamImportText(
    ['1. What is the capital of Egypt?', 'A) Cairo*', 'B) Giza'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.questions[0].type, 'MCQ');
  assert.equal(preview.questions[0].options[0].isCorrect, true);
});

test('reports a warning when no question start is found', () => {
  const preview = parseExamImportText(['A) Cairo*', 'B) Giza', 'E: note'].join('\n'), 'MCQ');

  assert.deepEqual(preview.questions, []);
  assert.equal(preview.warnings.length, 1);
  assert.match(preview.warnings[0].message, /سؤال/);
});

test('keeps a row with no correct option in the preview so it can be repaired', () => {
  const preview = parseExamImportText(
    ['1. [MCQ] Pick one.', 'A) Alpha', 'B) Beta'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.questions.length, 1);
  assert.equal(preview.questions[0].prompt, 'Pick one.');
  assert.deepEqual(preview.questions[0].options, [
    { text: 'Alpha', isCorrect: false, sortOrder: 0 },
    { text: 'Beta', isCorrect: false, sortOrder: 1 },
  ]);
  assert.equal(preview.issues.length, 2);
  assert.deepEqual(preview.issues.map((issue) => issue.message), [
    'حدد إجابة صحيحة واحدة على الأقل',
    'يجب تحديد إجابة صحيحة واحدة فقط',
  ]);
  assert.ok(preview.issues.every((issue) => issue.row === 1 && issue.field === 'options'));
});

test('keeps a row with out-of-range points in the preview and flags it', () => {
  const preview = parseExamImportText(
    ['3. [MCQ] Pick one.', 'A) Alpha*', 'B) Beta', 'P: 21'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.questions.length, 1);
  assert.equal(preview.questions[0].points, 21);
  assert.equal(preview.issues.length, 1);
  assert.equal(preview.issues[0].row, 3);
  assert.equal(preview.issues[0].field, 'points');
});

test('flags negative and decimal point values instead of defaulting', () => {
  for (const value of ['-2', '2.5']) {
    const preview = parseExamImportText(
      ['1. [MCQ] Pick one.', 'A) Alpha*', 'B) Beta', `P: ${value}`].join('\n'),
      'MCQ',
    );

    assert.equal(preview.questions.length, 1, `question should stay in preview for ${value}`);
    assert.equal(preview.issues.length, 1, `expected one point issue for ${value}`);
    assert.equal(preview.issues[0].row, 1);
    assert.equal(preview.issues[0].field, 'points');
    assert.match(preview.issues[0].message, new RegExp(value));
  }
});

test('preserves distinct repair messages for one option with no correct answer', () => {
  const preview = parseExamImportText(['1. [MCQ] Pick one.', 'A) Alpha'].join('\n'), 'MCQ');

  assert.equal(preview.questions.length, 1);
  assert.equal(preview.issues.length, 3);
  assert.deepEqual(preview.issues.map((issue) => issue.message), [
    'اختر خيارين على الأقل',
    'حدد إجابة صحيحة واحدة على الأقل',
    'يجب تحديد إجابة صحيحة واحدة فقط',
  ]);
  assert.ok(preview.issues.every((issue) => issue.row === 1 && issue.field === 'options'));
});

test('exposes explicit source rows on preview questions for numbered documents', () => {
  const preview = parseExamImportText(
    [
      '5. [MCQ] First question?',
      'A) Alpha*',
      'B) Beta',
      'P: 21',
      'Q: [MCQ] Second question?',
      'A) Gamma',
      'B) Delta',
    ].join('\n'),
    'MCQ',
  );

  assert.deepEqual(preview.questions.map((question) => question.row), [5, 6]);
  assert.ok(preview.issues.some((issue) => issue.row === 5 && issue.field === 'points'));
  assert.ok(preview.issues.some((issue) => issue.row === 6 && issue.field === 'options'));
});

test('numbers Q: rows after the last explicit question number', () => {
  const preview = parseExamImportText(
    [
      '5. [MCQ] First question?',
      'A) Alpha*',
      'B) Beta',
      'P: 21',
      'Q: [MCQ] Second question?',
      'A) Gamma*',
      'B) Delta',
      'P: 21',
    ].join('\n'),
    'MCQ',
  );

  assert.deepEqual(preview.issues.map((issue) => issue.row), [5, 6]);
  assert.deepEqual(preview.questions.map((question) => question.row), [5, 6]);
});

test('warns on A: for choice questions without changing correctness', () => {
  const preview = parseExamImportText(
    ['1. [MCQ] Pick one.', 'A) Alpha*', 'B) Beta', 'A: Alpha'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.warnings.length, 1);
  assert.match(preview.warnings[0].message, /A:/);
  assert.deepEqual(preview.questions[0].options, [
    { text: 'Alpha', isCorrect: true, sortOrder: 0 },
    { text: 'Beta', isCorrect: false, sortOrder: 1 },
  ]);
});

test('warns on A)/B) lines for TRUE_FALSE and synthesizes options', () => {
  const preview = parseExamImportText(
    ['1. [TF] Is the sky blue?', 'A) yes*', 'B) no', 'A: False'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.warnings.length, 2);
  assert.deepEqual(preview.questions[0].options, [
    { text: 'صح', isCorrect: false, sortOrder: 0 },
    { text: 'خطأ', isCorrect: true, sortOrder: 1 },
  ]);
});

test('builds a TRUE_FALSE template with the answer selector and Arabic option hint', () => {
  const template = buildImportTemplate('TRUE_FALSE');

  assert.match(template, /A: True/);
  assert.match(template, /خياران: صح \/ خطأ/);
  assert.match(template, /\[TF\]/);
});

test('recognizes English and Arabic true/false answers', () => {
  assert.equal(parseTrueFalseAnswer('True'), 'صح');
  assert.equal(parseTrueFalseAnswer('FALSE'), 'خطأ');
  assert.equal(parseTrueFalseAnswer('صحيح'), 'صح');
  assert.equal(parseTrueFalseAnswer('خطأ'), 'خطأ');
  assert.equal(parseTrueFalseAnswer('maybe'), null);
});

test('parses an Arabic paper with Arabic option markers and an answer key', () => {
  const preview = parseExamImportText(
    ['1- ما عاصمة مصر؟', 'أ) القاهرة', 'ب) الجيزة', 'ج) الإسكندرية', 'الإجابة: أ', 'النقاط: ٢'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.questions.length, 1);
  assert.equal(preview.questions[0].prompt, 'ما عاصمة مصر؟');
  assert.equal(preview.questions[0].points, 2);
  assert.deepEqual(
    preview.questions[0].options.map((option) => [option.text, option.isCorrect]),
    [
      ['القاهرة', true],
      ['الجيزة', false],
      ['الإسكندرية', false],
    ],
  );
  assert.deepEqual(preview.issues, []);
});

test('splits inline OCR options and applies an Arabic answer key', () => {
  const preview = parseExamImportText(
    ['1. [MCQ] ما هو 2 + 2؟ أ) 3 ب) 4 ج) 5', 'الإجابة: ب'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.questions.length, 1);
  assert.equal(preview.questions[0].prompt, 'ما هو 2 + 2؟');
  assert.deepEqual(
    preview.questions[0].options.map((option) => [option.text, option.isCorrect]),
    [
      ['3', false],
      ['4', true],
      ['5', false],
    ],
  );
});

test('reads Arabic-Indic numbering and answer letters', () => {
  const preview = parseExamImportText(
    ['٢. [MCQ] اختر العدد الزوجي.', 'أ) ٣', 'ب) ٨', 'الإجابة: ب'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.questions[0].row, 2);
  assert.deepEqual(
    preview.questions[0].options.map((option) => [option.text, option.isCorrect]),
    [
      ['3', false],
      ['8', true],
    ],
  );
});

test('accepts an English answer key for choice questions', () => {
  const preview = parseExamImportText(
    ['1. [MCQ] Capital?', 'A) Cairo', 'B) Giza', 'Answer: B'].join('\n'),
    'MCQ',
  );

  assert.deepEqual(
    preview.questions[0].options.map((option) => [option.text, option.isCorrect]),
    [
      ['Cairo', false],
      ['Giza', true],
    ],
  );
  assert.deepEqual(preview.warnings, []);
});

test('keeps an option whose marker OCR mangled into "=("', () => {
  const preview = parseExamImportText(
    [
      '1- ما هو العضو المسؤول عن ضخ الدم في الجسم؟',
      'أ) الكبد',
      '=( القلب',
      'ج) الرئة',
      'د) الكلية',
      'الإجابة: ب',
    ].join('\n'),
    'MCQ',
  );

  assert.deepEqual(
    preview.questions[0].options.map((option) => [option.text, option.isCorrect]),
    [
      ['الكبد', false],
      ['القلب', true],
      ['الرئة', false],
      ['الكلية', false],
    ],
  );
});

test('strips a stray letter before the option marker and ignores page noise', () => {
  const preview = parseExamImportText(
    [
      '1- ما الوحدة المستخدمة لقياس شدة التيار الكهربائي؟',
      'أ) الفولت',
      'اب) الأمبير',
      'ج) الأوم',
      'د) الواط',
      '[REET',
      'الإجابة: ب',
    ].join('\n'),
    'MCQ',
  );

  assert.deepEqual(
    preview.questions[0].options.map((option) => option.text),
    ['الفولت', 'الأمبير', 'الأوم', 'الواط'],
  );
  assert.deepEqual(
    preview.questions[0].options.map((option) => option.isCorrect),
    [false, true, false, false],
  );
});


test('accepts numbered questions in many written forms', () => {
  const preview = parseExamImportText(
    [
      'السؤال الأول: ما عاصمة مصر؟',
      'أ) القاهرة',
      'ب) الجيزة',
      'الإجابة: أ',
      'سؤال 2) كم عدد أيام الأسبوع؟',
      'أ) 5',
      'ب) 7',
      'الإجابة: ب',
      'Q3: What is 2 + 2?',
      'A) 3',
      'B) 4',
      'Answer: B',
      '(4) ما لون السماء؟',
      'أ) أخضر',
      'ب) أزرق',
      'الإجابة: ب',
    ].join('\n'),
    'MCQ',
  );

  assert.equal(preview.questions.length, 4);
  assert.deepEqual(
    preview.questions.map((question) => [question.row, question.prompt, question.points]),
    [
      [1, 'ما عاصمة مصر؟', 1],
      [2, 'كم عدد أيام الأسبوع؟', 1],
      [3, 'What is 2 + 2?', 1],
      [4, 'ما لون السماء؟', 1],
    ],
  );
  assert.deepEqual(preview.questions.map((question) => question.options.find((option) => option.isCorrect)?.text), [
    'القاهرة', '7', '4', 'أزرق',
  ]);
});

test('accepts unnumbered questions that end with a question mark', () => {
  const preview = parseExamImportText(
    ['ما عاصمة مصر؟', 'أ) القاهرة', 'ب) الجيزة', 'الإجابة: أ', 'كم عدد الكواكب؟', 'أ) 7', 'ب) 8', 'الإجابة: ب'].join('\n'),
    'MCQ',
  );

  assert.equal(preview.questions.length, 2);
  assert.deepEqual(preview.questions.map((question) => question.prompt), ['ما عاصمة مصر؟', 'كم عدد الكواكب؟']);
  assert.deepEqual(preview.questions.map((question) => question.options.find((option) => option.isCorrect)?.text), [
    'القاهرة', '8',
  ]);
});
