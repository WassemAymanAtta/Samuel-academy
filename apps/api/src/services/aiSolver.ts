import { config } from '../lib/config';
import { badRequest } from '../lib/errors';

/**
 * Fills the answer key for imported questions that arrived without one.
 * Uses any OpenAI-compatible chat-completions endpoint; a Gemini key
 * ("AIza…") automatically targets Google's OpenAI-compatible API.
 */

export type SolverQuestionType = 'MCQ' | 'TRUE_FALSE' | 'MULTIPLE_SELECT' | 'SHORT_ANSWER';

export interface SolverQuestion {
  type: SolverQuestionType;
  prompt: string;
  options: Array<{ label: string; text: string }>;
  points?: number;
}

export interface SolverSuggestion {
  index: number;
  /** Option label for choice questions, "صح"/"خطأ", or the expected text. */
  answer: string;
  explanation?: string;
}

const BATCH_SIZE = 15;
const REQUEST_TIMEOUT_MS = 60_000;

export function isAiConfigured() {
  return Boolean(config.ai.apiKey);
}

export function aiStatus() {
  return {
    configured: isAiConfigured(),
    model: isAiConfigured() ? config.ai.model : null,
  };
}

/** Arabic letters are frequently typed with different hamza/alef forms. */
function normalizeLetter(value: string) {
  return value
    .trim()
    .replace(/[()\[\].:：\-]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toUpperCase();
}

function stripCodeFence(content: string) {
  return content
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/, '')
    .trim();
}

function parseSuggestions(content: string): Array<{ index?: unknown; answer?: unknown; explanation?: unknown }> {
  const cleaned = stripCodeFence(content);
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end <= start) throw new Error('AI response did not contain a JSON array');
  const parsed = JSON.parse(cleaned.slice(start, end + 1));
  if (!Array.isArray(parsed)) throw new Error('AI response was not an array');
  return parsed;
}

function resolveAnswer(question: SolverQuestion, raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  if (question.type === 'TRUE_FALSE') {
    const normalized = normalizeLetter(value);
    if (['صح', 'صحيح', 'TRUE', 'T', 'YES', 'نعم'].includes(normalized)) return 'صح';
    if (['خطا', 'خطأ', 'خطاء', 'FALSE', 'F', 'NO', 'لا'].includes(normalized)) return 'خطأ';
    return null;
  }

  if (question.type === 'SHORT_ANSWER') return value.slice(0, 500);

  if (question.type === 'MULTIPLE_SELECT') {
    const parts = value.split(/[,،/|+]|\s+و\s+/).map((part) => part.trim()).filter(Boolean);
    const labels = parts
      .map((part) => matchOption(question, part))
      .filter((label): label is string => Boolean(label));
    return labels.length > 0 ? [...new Set(labels)].join(',') : null;
  }

  return matchOption(question, value);
}

/** Accepts a label ("ب"), a "ب) النص" pair, or the option text itself. */
function matchOption(question: SolverQuestion, value: string): string | null {
  const trimmed = value.trim();
  const direct = normalizeLetter(trimmed);
  const byLabel = question.options.find((option) => normalizeLetter(option.label) === direct);
  if (byLabel) return byLabel.label;

  const pair = trimmed.match(/^([^\s)\-.:]+)\s*[)\-.:]\s*(.+)$/);
  if (pair) {
    const label = normalizeLetter(pair[1]);
    const labelled = question.options.find((option) => normalizeLetter(option.label) === label);
    if (labelled) return labelled.label;
  }

  const byText = question.options.find((option) => normalizeLetter(option.text) === direct);
  if (byText) return byText.label;

  const loose = question.options.find(
    (option) => normalizeLetter(option.text).includes(direct) && direct.length > 1,
  );
  return loose?.label ?? null;
}

function buildPrompt(questions: SolverQuestion[], offset: number) {
  const lines = questions.map((question, index) => {
    const head = `#${offset + index + 1} [${question.type}] ${question.prompt}`;
    if (question.type === 'TRUE_FALSE' || question.type === 'SHORT_ANSWER' || question.options.length === 0) {
      return head;
    }
    const options = question.options.map((option) => `${option.label}) ${option.text}`).join('\n');
    return `${head}\n${options}`;
  });

  return [
    'أنت مدرّس خبير. اقرأ كل سؤال وحدّد الإجابة الصحيحة.',
    'أعد النتيجة كمصفوفة JSON فقط، بلا أي شرح خارجها، بالشكل:',
    '[{"index":1,"answer":"ب","explanation":"سبب قصير جدًا"}]',
    '- index: نفس رقم السؤال بعد علامة #.',
    '- answer: حرف الخيار كما هو مطبوع (أ/ب/ج/د أو A/B/C/D) في أسئلة الاختيار،',
    '  و"صح" أو "خطأ" في أسئلة الصح والخطأ، ونص الإجابة المختصرة في أسئلة الإجابة القصيرة.',
    '- في الاختيار المتعدد اكتب الحروف مفصولة بفاصلة: "ب,ج".',
    '- إن لم تكن متأكدًا فاختر أفضل إجابة ممكنة؛ لا تترك answer فارغًا.',
    '',
    ...lines,
  ].join('\n');
}

async function requestBatch(questions: SolverQuestion[], offset: number): Promise<SolverSuggestion[]> {
  const body = JSON.stringify({
    model: config.ai.model,
    temperature: 0.1,
    messages: [
      { role: 'system', content: 'You are an exam answer-key generator. Return only valid JSON.' },
      { role: 'user', content: buildPrompt(questions, offset) },
    ],
  });

  let lastDetail = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${config.ai.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.ai.apiKey}`,
        },
        body,
        signal: controller.signal,
      });

      if (response.ok) {
        const payload = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = payload.choices?.[0]?.message?.content;
        if (!content) throw new Error('AI provider returned an empty answer');

        return parseSuggestions(content).map((item, fallbackIndex) => ({
          index: Number(item.index) || offset + fallbackIndex + 1,
          answer: String(item.answer ?? ''),
          explanation: typeof item.explanation === 'string' ? item.explanation : undefined,
        }));
      }

      lastDetail = await response.text().catch(() => '');
      console.error('ai_solver_request_failed', response.status, lastDetail.slice(0, 500));

      // Busy or rate-limited providers usually recover on a second try.
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw badRequest('مفتاح الذكاء الاصطناعي غير صالح أو لا يملك صلاحية الاستخدام. راجع المفتاح في إعدادات السيرفر.');
      }
      if (response.status === 429) {
        throw badRequest('تم تجاوز حد استخدام مزوّد الذكاء الاصطناعي مؤقتًا. انتظر قليلًا ثم أعد المحاولة.');
      }
      if (response.status >= 500) {
        throw badRequest('مزوّد الذكاء الاصطناعي مشغول الآن. أعد المحاولة بعد دقيقة.');
      }
      throw new Error(`AI provider returned ${response.status}`);
    } finally {
      clearTimeout(timer);
    }
  }

  throw badRequest(
    `تعذّر الاتصال بمزوّد الذكاء الاصطناعي. ${lastDetail ? 'حاول مرة أخرى بعد قليل.' : ''}`.trim(),
  );
}

export async function solveQuestions(questions: SolverQuestion[]): Promise<SolverSuggestion[]> {
  if (!isAiConfigured()) {
    throw badRequest(
      'خدمة الحل الآلي غير مُفعّلة. أضف مفتاح AI_API_KEY (OpenAI أو Gemini) في إعدادات السيرفر ثم أعد المحاولة.',
    );
  }
  if (questions.length === 0) return [];
  if (questions.length > 200) throw badRequest('الحد الأقصى 200 سؤال في المرة الواحدة');

  const output: SolverSuggestion[] = [];
  for (let offset = 0; offset < questions.length; offset += BATCH_SIZE) {
    const batch = questions.slice(offset, offset + BATCH_SIZE);
    const suggestions = await requestBatch(batch, offset);
    output.push(...suggestions);
  }

  // Keep only suggestions we can map onto the question's own options.
  return output
    .map((suggestion): SolverSuggestion | null => {
      const question = questions[suggestion.index - 1];
      if (!question) return null;
      const answer = resolveAnswer(question, suggestion.answer);
      if (!answer) return null;
      return {
        index: suggestion.index,
        answer,
        explanation: suggestion.explanation?.slice(0, 500),
      };
    })
    .filter((item): item is SolverSuggestion => item !== null);
}
