import { z } from 'zod';

const id = z.string().min(1);
const optionalText = z.string().trim().max(2000).optional().nullable();

export const optionSchema = z.object({
  text: z.string().trim().min(1).max(300),
  isCorrect: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
});

export const questionTypes = z.enum(['MCQ', 'TRUE_FALSE', 'MULTIPLE_SELECT', 'SHORT_ANSWER']);

const questionFields = {
  type: questionTypes,
  prompt: z.string().trim().min(3).max(1000),
  explanation: optionalText,
  expectedAnswer: z.string().trim().max(300).optional().nullable(),
  points: z.number().int().min(1).max(20).default(1),
  sortOrder: z.number().int().default(0),
  options: z.array(optionSchema).max(50).default([]),
};

type QuestionValidationInput = {
  type: z.infer<typeof questionTypes>;
  expectedAnswer?: string | null;
  options: z.infer<typeof optionSchema>[];
};

function refineQuestion(data: QuestionValidationInput, ctx: z.RefinementCtx) {
  if (data.type === 'SHORT_ANSWER') {
    if (!data.expectedAnswer) {
      ctx.addIssue({ code: 'custom', path: ['expectedAnswer'], message: 'الإجابة النموذجية مطلوبة' });
    }
    return;
  }
  const correct = data.options.filter((o) => o.isCorrect).length;
  if (data.options.length < 2) {
    ctx.addIssue({ code: 'custom', path: ['options'], message: 'اختر خيارين على الأقل' });
  }
  if (correct < 1) {
    ctx.addIssue({ code: 'custom', path: ['options'], message: 'حدد إجابة صحيحة واحدة على الأقل' });
  }
  if ((data.type === 'MCQ' || data.type === 'TRUE_FALSE') && correct !== 1) {
    ctx.addIssue({ code: 'custom', path: ['options'], message: 'يجب تحديد إجابة صحيحة واحدة فقط' });
  }
  if (data.type === 'TRUE_FALSE' && data.options.length !== 2) {
    ctx.addIssue({ code: 'custom', path: ['options'], message: 'سؤال صح/خطأ يحتاج خيارين' });
  }
}

export const questionSchema = z.object({ examId: id, ...questionFields }).superRefine(refineQuestion);

export const questionImportRowSchema = z.object(questionFields).superRefine(refineQuestion);

export type QuestionImportRow = z.infer<typeof questionImportRowSchema>;
