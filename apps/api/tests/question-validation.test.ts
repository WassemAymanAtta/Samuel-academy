import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { questionImportRowSchema, questionSchema } from '../src/lib/questionValidation';

const mcqRow = {
  type: 'MCQ',
  prompt: 'ما عاصمة مصر؟',
  points: 5,
  options: [
    { text: 'القاهرة', isCorrect: true, sortOrder: 0 },
    { text: 'الإسكندرية', isCorrect: false, sortOrder: 1 },
  ],
};

test('questionImportRowSchema accepts an MCQ row with two options and one correct answer', () => {
  const result = questionImportRowSchema.safeParse(mcqRow);
  assert.equal(result.success, true);
});

test('questionImportRowSchema rejects TRUE_FALSE rows without exactly two options', () => {
  const oneOption = questionImportRowSchema.safeParse({
    type: 'TRUE_FALSE',
    prompt: 'هل القاهرة عاصمة مصر؟',
    options: [{ text: 'صحيح', isCorrect: true, sortOrder: 0 }],
  });
  const threeOptions = questionImportRowSchema.safeParse({
    type: 'TRUE_FALSE',
    prompt: 'هل القاهرة عاصمة مصر؟',
    options: [
      { text: 'صحيح', isCorrect: true, sortOrder: 0 },
      { text: 'خطأ', isCorrect: false, sortOrder: 1 },
      { text: 'لا أعرف', isCorrect: false, sortOrder: 2 },
    ],
  });
  assert.equal(oneOption.success, false);
  assert.equal(threeOptions.success, false);
});

test('questionImportRowSchema rejects SHORT_ANSWER without expectedAnswer', () => {
  const result = questionImportRowSchema.safeParse({
    type: 'SHORT_ANSWER',
    prompt: 'ما عاصمة مصر؟',
  });
  assert.equal(result.success, false);
});

test('questionSchema still requires examId', () => {
  assert.throws(
    () => questionSchema.parse(mcqRow),
    (error: unknown) =>
      error instanceof z.ZodError && error.issues.some((issue) => issue.path[0] === 'examId'),
  );
  assert.equal(questionSchema.safeParse({ ...mcqRow, examId: 'exam-1' }).success, true);
});
