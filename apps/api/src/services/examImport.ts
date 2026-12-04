import { z } from 'zod';
import {
  questionImportRowSchema,
  questionTypes,
  type QuestionImportRow,
} from '../lib/questionValidation';

export type QuestionType = z.infer<typeof questionTypes>;

export type ExamImportIssue = { row: number; field: string; message: string };
export type ExamImportQuestion = QuestionImportRow & { row: number };

export type ExamImportPreview = {
  questions: ExamImportQuestion[];
  warnings: Array<{ row: number; message: string }>;
  issues: ExamImportIssue[];
};

type OptionDraft = { text: string; isCorrect: boolean; label: string };

type QuestionDraft = {
  row: number;
  type: QuestionType;
  prompt: string;
  sortOrder: number;
  points: number;
  explanation?: string;
  expectedAnswer?: string;
  trueFalseAnswer?: 'صح' | 'خطأ';
  invalidPointsValue?: string;
  options: OptionDraft[];
};

const TYPE_TAGS: Record<string, QuestionType> = {
  MCQ: 'MCQ',
  TF: 'TRUE_FALSE',
  MS: 'MULTIPLE_SELECT',
  SA: 'SHORT_ANSWER',
};

// Latin and Arabic option markers map to a position, so an answer key written as
// "الإجابة: ب" or "Answer: B" can select the same option.
const OPTION_MARKER = /^([A-Za-z]|[\u0621-\u064A])\s*[.)\u066B\-]\s*(.*)$/;
const OPTION_ORDER = [
  '\u0627', '\u0628', '\u062C', '\u062F', '\u0647', '\u0648', '\u0632', '\u062D',
  '\u0637', '\u064A', '\u0643', '\u0644', '\u0645', '\u0646', '\u0633', '\u0639',
  '\u0641', '\u0635', '\u0642', '\u0631', '\u0634', '\u062A', '\u062B', '\u062E',
  '\u0630', '\u0636', '\u0638', '\u063A',
];

// Accept the many ways a paper can introduce a question: numbered in Latin or
// Arabic digits, prefixed by Q/Question/س/سؤال/السؤال, with any common separator,
// or simply a line that reads as a question (handled in the parser below).
const QUESTION_START = /^(?:(?:q(?=uestion\b|[0-9\s:.\-)\]]|$)(?:uestion)?|سؤال|السؤال|س(?=[0-9\s:.\-)\]،]))\s*(?:رقم\s*)?[:\-.]?\s*(\d*)\s*[.)\-:،]?\s*|[({\[]?(\d{1,3})[)}\]]?\s*[.)\-:،]\s*)(.*)$/i;
const ANSWER_LINE = /^(?:A(?:nswer)?|\u0627\u0644\u0625\u062C\u0627\u0628\u0629|\u0627\u0644\u0627\u062C\u0627\u0628\u0629|\u0627\u0644\u062C\u0648\u0627\u0628|\u0627\u0644\u0625\u062C\u0627\u0628\u0629 \u0627\u0644\u0635\u062D\u064A\u062D\u0629|\u0627\u0644\u0627\u062C\u0627\u0628\u0629 \u0627\u0644\u0635\u062D\u064A\u062D\u0629)\s*[:\uFF1A]\s*(.*)$/i;
const EXPLANATION_LINE = /^(?:E(?:xplanation)?|\u0627\u0644\u062A\u0641\u0633\u064A\u0631|\u0627\u0644\u0634\u0631\u062D)\s*[:\uFF1A]\s*(.*)$/i;
const POINTS_LINE = /^(?:P(?:oints)?|\u0627\u0644\u0646\u0642\u0627\u0637|\u0627\u0644\u062F\u0631\u062C\u0627\u062A)\s*[:\uFF1A]\s*(.*)$/i;
const TYPE_TAG = /^\[(MCQ|TF|MS|SA)\]\s*(.*)$/i;

const ARABIC_DIGITS = '\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669';

const ARABIC_ORDINALS: Record<string, string> = {
  'الأول': '1', 'الأولى': '1', 'الثاني': '2', 'الثانية': '2', 'الثالث': '3', 'الثالثة': '3',
  'الرابع': '4', 'الرابعة': '4', 'الخامس': '5', 'الخامسة': '5', 'السادس': '6', 'السادسة': '6',
  'السابع': '7', 'السابعة': '7', 'الثامن': '8', 'الثامنة': '8', 'التاسع': '9', 'التاسعة': '9',
  'العاشر': '10', 'العاشرة': '10',
};

/** Convert Arabic-Indic digits, ordinal words and colon variants OCR produces. */
function normalizeOcrLine(value: string): string {
  return value
    .replace(/[\u0660-\u0669]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(/\uFF1A/g, ':')
    .replace(/\u200F|\u200E/g, '')
    .replace(
      /^(السؤال|سؤال|س|Question|Q)\s+(الأول|الأولى|الثاني|الثانية|الثالث|الثالثة|الرابع|الرابعة|الخامس|الخامسة|السادس|السادسة|السابع|السابعة|الثامن|الثامنة|التاسع|التاسعة|العاشر|العاشرة)\s*[:.\-)،]?\s*/i,
      (_match, label: string, ordinal: string) => `${label} ${ARABIC_ORDINALS[ordinal]}: `,
    );
}

/** Normalise an option marker so Latin and Arabic keys compare equal. */
function optionPosition(label: string): number | null {
  const marker = label.trim();
  if (!marker) return null;
  if (/^[A-Za-z]$/.test(marker)) return marker.toUpperCase().charCodeAt(0) - 65;
  const normalized = marker.replace(/[\u0623\u0625\u0622]/g, '\u0627').replace(/\u0629/g, '\u0647');
  const index = OPTION_ORDER.indexOf(normalized);
  return index === -1 ? null : index;
}

/**
 * OCR and Word documents often place the options on one line:
 * "1. ما عاصمة مصر؟ أ) القاهرة ب) الجيزة". Split those into separate lines so the
 * regular option parser sees them.
 */
function splitInlineOptions(line: string): string[] {
  const marker = /(?:^|\s)([A-Za-z]|[\u0621-\u064A])\s*[)\-\u066B]\s+/g;
  const starts: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = marker.exec(line)) !== null) {
    starts.push(match.index + match[0].indexOf(match[1]));
  }
  if (starts.length < 2) return [line];
  const parts: string[] = [];
  const head = line.slice(0, starts[0]).trim();
  if (head) parts.push(head);
  starts.forEach((start, index) => {
    const end = starts[index + 1] ?? line.length;
    parts.push(line.slice(start, end).trim());
  });
  return parts;
}

function expandLine(rawLine: string): string[] {
  return splitInlineOptions(normalizeOcrLine(rawLine));
}

/** Read "ب" / "B" / "A, C" as option keys; anything longer is free text. */
function answerKeys(value: string): number[] {
  const tokens = value
    .split(/[\s,\u060C\u061B\/\u0648+]+/)
    .map((token) => token.replace(/[.)\-\u066B]/g, '').trim())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return [];
  if (!tokens.every((token) => /^[A-Za-z\u0621-\u064A]$/.test(token))) return [];
  return tokens
    .map((token) => optionPosition(token))
    .filter((position): position is number => position !== null);
}

export function parseTrueFalseAnswer(value: string): 'صح' | 'خطأ' | null {
  const normalized = value.trim().toLowerCase();
  if (['true', 'yes', 'صح', 'صحيح', 'ص'].includes(normalized)) return 'صح';
  if (['false', 'no', 'خطأ', 'خطا', 'كاذب'].includes(normalized)) return 'خطأ';
  return null;
}

const ARABIC_LETTER_RANGE = /[\u0621-\u064A]/;

function looksLikeQuestionPrompt(line: string): boolean {
  const value = line.trim();
  if (value.length < 6 || value.length > 500) return false;
  if (!/[A-Za-z\u0621-\u064A]/.test(value)) return false;
  // Option/answer/metadata lines must not start a question draft.
  if (OPTION_MARKER.test(value)) return false;
  if (ANSWER_LINE.test(value) || EXPLANATION_LINE.test(value) || POINTS_LINE.test(value)) return false;
  if (TYPE_TAG.test(value)) return false;
  // Page furniture / headings that are unlikely to be a question.
  if (/^(?:page|\u0635\u0641\u062D\u0629|\u0627\u0644\u0635\u0641\u062D\u0629|\u0627\u0633\u0645\s+\u0627\u0644\u0637\u0627\u0644\u0628|\u0627\u0644\u0627\u0633\u0645|\u0627\u0644\u062A\u0627\u0631\u064A\u062E|\u0627\u0644\u062F\u0631\u062C\u0629|\u0627\u0644\u0645\u0627\u062F\u0629|\u0627\u0644\u0641\u0635\u0644|\u0627\u0644\u0635\u0641|\u0627\u0644\u0645\u062F\u0631\u0633\u0629)\b/i.test(value)) return false;
  // Pure numbers / separators.
  if (/^[\d\s.\-_=]+$/.test(value)) return false;
  return true;
}


/**
 * OCR often damages the option marker itself: "ب) القلب" comes out as "=( القلب"
 * or "اب) الأمبير". When such a line still reads as a short option phrase, keep
 * it as the next option instead of throwing the option away (which used to shift
 * the answer key onto the wrong choice).
 */
function implicitOption(line: string, draft: QuestionDraft): OptionDraft | null {
  if (draft.type !== 'MCQ' && draft.type !== 'MULTIPLE_SELECT') return null;
  if (draft.options.length === 0 || draft.options.length >= 8) return null;

  let value = line.replace(/^[^A-Za-z\u0621-\u064A]+/, '').trim();
  if (!value) return null;

  // "اب) الأمبير": a stray letter before the real marker.
  const doubled = /^([A-Za-z\u0621-\u064A])\s*([A-Za-z\u0621-\u064A])\s*[.)\u066B]\s*(.+)$/.exec(value);
  if (doubled && optionPosition(doubled[2]) !== null) value = doubled[3].trim();
  const marked = /^([A-Za-z\u0621-\u064A])\s*[.)\u066B]\s*(.+)$/.exec(value);
  const label = marked ? marked[1] : null;
  if (marked) value = marked[2].trim();

  if (value.length < 2 || value.length > 60) return null;
  // Latin-only lines must carry a marker; otherwise they are page noise ("[REET").
  if (!ARABIC_LETTER_RANGE.test(value) && !marked) return null;
  // Page furniture and leftovers ("الصفحة 1 من 2") are not options.
  if (/\d/.test(value) && !marked) return null;
  if (/[?؟:،]/.test(value) || value.endsWith('.')) return null;

  const expected = OPTION_ORDER[draft.options.length] ?? String.fromCharCode(65 + draft.options.length);
  const text = value.replace(/\*\s*$/, '').trim();
  if (!text) return null;
  return { text, isCorrect: value.endsWith('*'), label: label ?? expected };
}


function startDraft(
  remainder: string,
  defaultType: QuestionType,
  row: number,
  sortOrder: number,
): QuestionDraft {
  const tag = TYPE_TAG.exec(remainder);
  const type = tag ? TYPE_TAGS[tag[1].toUpperCase()] : defaultType;
  return {
    row,
    type,
    prompt: (tag ? tag[2] : remainder).trim(),
    sortOrder,
    points: 1,
    options: [],
  };
}

function toIssue(row: number, issue: z.ZodIssue): ExamImportIssue {
  const field = issue.path.join('.') || 'question';
  const message = field === 'points' ? 'النقاط يجب أن تكون بين 1 و 20' : issue.message;
  return { row, field, message };
}

function finishDraft(
  draft: QuestionDraft,
  questions: ExamImportQuestion[],
  issues: ExamImportIssue[],
): void {
  const options: Array<{ text: string; isCorrect: boolean }> =
    draft.type === 'TRUE_FALSE'
      ? [
          { text: 'صح', isCorrect: draft.trueFalseAnswer === 'صح' },
          { text: 'خطأ', isCorrect: draft.trueFalseAnswer === 'خطأ' },
        ]
      : draft.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect }));

  const candidate: Record<string, unknown> = {
    type: draft.type,
    prompt: draft.prompt,
    points: draft.points,
    sortOrder: draft.sortOrder,
    options: options.map((option, index) => ({ ...option, sortOrder: index })),
  };
  if (draft.explanation !== undefined) candidate.explanation = draft.explanation;
  if (draft.type === 'SHORT_ANSWER') candidate.expectedAnswer = draft.expectedAnswer ?? '';

  const seenIssues = new Set<string>();
  const addIssue = (issue: ExamImportIssue): void => {
    const key = `${issue.row}\u0000${issue.field}\u0000${issue.message}`;
    if (seenIssues.has(key)) return;
    seenIssues.add(key);
    issues.push(issue);
  };

  const result = questionImportRowSchema.safeParse(candidate);
  // Keep invalid rows in the preview so the teacher can repair them; Task 4 blocks the commit.
  const question = result.success ? result.data : (candidate as QuestionImportRow);
  questions.push({ ...question, row: draft.row });
  if (!result.success) {
    for (const issue of result.error.issues) addIssue(toIssue(draft.row, issue));
  }
  if (draft.invalidPointsValue !== undefined) {
    addIssue({
      row: draft.row,
      field: 'points',
      message: `قيمة النقاط "${draft.invalidPointsValue}" غير صالحة؛ استخدم عددًا صحيحًا من 1 إلى 20`,
    });
  }
}

export function parseExamImportText(text: string, defaultType: QuestionType): ExamImportPreview {
  const preview: ExamImportPreview = { questions: [], warnings: [], issues: [] };
  let draft: QuestionDraft | null = null;
  let lastRow = 0;
  let startedRows = 0;

  for (const rawLine of text.split(/\r?\n/)) {
    for (const expanded of expandLine(rawLine)) {
      const line = expanded.trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;

      const questionStart = QUESTION_START.exec(line);
      if (questionStart) {
        if (draft) finishDraft(draft, preview.questions, preview.issues);
        const ordinal = questionStart[1] ?? questionStart[2];
        const row = ordinal ? Number(ordinal) : lastRow + 1;
        lastRow = row;
        draft = startDraft(questionStart[3], defaultType, row, startedRows);
        startedRows += 1;
        continue;
      }

      // Many real papers have no numbering at all. A line ending in a question
      // mark is still a question; start a new one when the previous draft is
      // complete or already long enough to be a prompt of its own.
      if (/[?؟]\s*$/.test(line) && line.length >= 10) {
        if (draft && (draft.options.length > 0 || draft.prompt.length > 60)) {
          finishDraft(draft, preview.questions, preview.issues);
        }
        lastRow += 1;
        draft = startDraft(line, defaultType, lastRow, startedRows);
        startedRows += 1;
        continue;
      }

      if (!draft) {
        // Some papers have no numbers and no question marks; a plausible text
        // line starts a draft so option/answer lines that follow can attach to it.
        if (looksLikeQuestionPrompt(line)) {
          lastRow += 1;
          draft = startDraft(line, defaultType, lastRow, startedRows);
          startedRows += 1;
        }
        continue;
      }

      const option = OPTION_MARKER.exec(line);
      if (option) {
        if (draft.type === 'TRUE_FALSE') {
          preview.warnings.push({
            row: draft.row,
            message: `سؤال صح/خطأ: تم تجاهل الخيار ${option[1]})؛ الخياران: صح / خطأ تُنشأ تلقائيًا`,
          });
          continue;
        }
        const value = option[2].trim();
        draft.options.push({
          text: value.replace(/\*\s*$/, '').trim(),
          isCorrect: value.endsWith('*'),
          label: option[1],
        });
        continue;
      }

      const answer = ANSWER_LINE.exec(line);
      if (answer) {
        const value = answer[1].trim();
        if (draft.type === 'TRUE_FALSE') {
          const parsed = parseTrueFalseAnswer(value);
          if (parsed) draft.trueFalseAnswer = parsed;
          else {
            preview.warnings.push({
              row: draft.row,
              message: `قيمة الإجابة "${value}" غير مفهومة؛ استخدم A: True أو A: False`,
            });
          }
        } else if (draft.type === 'SHORT_ANSWER') {
          draft.expectedAnswer = value;
        } else {
          // The source paper usually prints an answer key ("الإجابة: ب"); apply it
          // to the matching option instead of asking the teacher to redo it.
          const positions = answerKeys(value);
          const resolved: number[] = [];
          for (const position of positions) {
            const byLabel = draft.options.findIndex((item) => optionPosition(item.label) === position);
            if (byLabel !== -1) resolved.push(byLabel);
            else if (position >= 0 && position < draft.options.length) resolved.push(position);
          }
          if (resolved.length > 0) {
            draft.options.forEach((item, index) => {
              item.isCorrect = resolved.includes(index);
            });
          } else if (/^[\u0621-\u064A]$/.test(value)) {
            preview.warnings.push({
              row: draft.row,
              message: `الإجابة "${value}" لا تطابق أي خيار مضاف`,
            });
          } else {
            preview.warnings.push({
              row: draft.row,
              message: 'A: تُستخدم لإجابة صح/خطأ أو الإجابة النموذجية فقط؛ حدد الصحيح بعلامة *',
            });
          }
        }
        continue;
      }

      const explanation = EXPLANATION_LINE.exec(line);
      if (explanation) {
        draft.explanation = explanation[1].trim();
        continue;
      }

      const points = POINTS_LINE.exec(line);
      if (points) {
        const value = points[1].trim();
        if (/^\d+$/.test(value)) draft.points = Number(value);
        else if (value) draft.invalidPointsValue = value;
        continue;
      }

      const implicit = implicitOption(line, draft);
      if (implicit) {
        draft.options.push(implicit);
        continue;
      }

      // A wrapped prompt line (OCR breaks long questions) continues the question
      // until the first option appears.
      if (draft.options.length === 0 && draft.prompt.length < 900) {
        draft.prompt = `${draft.prompt} ${line}`.trim();
        continue;
      }

      // After options/answers were seen, a fresh prompt-like line is the next
      // question (covers papers with no numbering and no question marks).
      if (draft.options.length > 0 && looksLikeQuestionPrompt(line)) {
        finishDraft(draft, preview.questions, preview.issues);
        lastRow += 1;
        draft = startDraft(line, defaultType, lastRow, startedRows);
        startedRows += 1;
        continue;
      }
    }
  }

  if (draft) finishDraft(draft, preview.questions, preview.issues);
  if (preview.questions.length === 0 && preview.issues.length === 0) {
    preview.warnings.push({
      row: 0,
      message: 'لم نتمكن من تحديد أسئلة واضحة في الملف. تأكد أن النص مقروء، أو أضف علامة استفهام/رقمًا في بداية كل سؤال، ثم أعد المحاولة.',
    });
  }
  return preview;
}

export function buildImportTemplate(type: QuestionType): string {
  const header = [
    '# قالب استيراد الأسئلة',
    '# ابدأ كل سؤال برقم ونقطة (1.) أو Q:، وضع علامة * على الخيار الصحيح',
    '# E: للتفسير، P: للنقاط من 1 إلى 20',
  ];

  switch (type) {
    case 'TRUE_FALSE':
      return [
        ...header,
        '# سؤال صح/خطأ: الخياران: صح / خطأ تُنشأ تلقائيًا؛ لا تكتب A) أو B)',
        '# استخدم A: True أو A: False لتحديد الإجابة',
        '1. [TF] هل القاهرة عاصمة مصر؟',
        'A: True',
        'E: القاهرة هي عاصمة مصر.',
        'P: 1',
      ].join('\n');
    case 'MULTIPLE_SELECT':
      return [
        ...header,
        '# اختيار متعدد: أكثر من خيار صحيح',
        '1. [MS] اختر الأعداد الأولية.',
        'A) 2*',
        'B) 4',
        'C) 5*',
        'E: 2 و5 عددان أوليان.',
        'P: 3',
      ].join('\n');
    case 'SHORT_ANSWER':
      return [
        ...header,
        '# إجابة قصيرة: اكتب الإجابة النموذجية بعد A: وافصل البدائل بـ |',
        '1. [SA] ما عاصمة مصر؟',
        'A: القاهرة | Cairo',
        'E: العاصمة هي القاهرة.',
        'P: 2',
      ].join('\n');
    default:
      return [
        ...header,
        '# اختيار واحد: إجابة صحيحة واحدة فقط',
        '1. [MCQ] ما عاصمة مصر؟',
        'A) القاهرة*',
        'B) الإسكندرية',
        'E: القاهرة هي العاصمة.',
        'P: 2',
      ].join('\n');
  }
}
