import path from 'node:path';
import mammoth from 'mammoth';
import { badRequest } from '../lib/errors';

/**
 * Vercel bundles this API as CommonJS, and its runtime refuses `require()` of an
 * ES module (ERR_REQUIRE_ESM). TypeScript also rewrites a plain `import()` into
 * `require()` in CommonJS output, so the only reliable way to load the ESM
 * `unpdf` package is an untraceable native dynamic import, resolved at runtime
 * from the files shipped by `includeFiles` in vercel.json.
 */
type UnpdfModule = {
  getDocumentProxy(data: Uint8Array): Promise<unknown>;
  extractText(pdf: unknown, options?: { mergePages?: boolean }): Promise<{ text: string | string[] }>;
};

let unpdfPromise: Promise<UnpdfModule> | undefined;

function loadUnpdf(): Promise<UnpdfModule> {
  if (!unpdfPromise) {
    unpdfPromise = new Function('specifier', 'return import(specifier)')('unpdf') as Promise<UnpdfModule>;
  }
  return unpdfPromise;
}

const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');
const DOCX_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // PK\x03\x04

function startsWithMagic(bytes: Buffer, magic: Buffer): boolean {
  return bytes.length >= magic.length && bytes.subarray(0, magic.length).equals(magic);
}

/** Extract plain text from an uploaded PDF or DOCX without persisting the file. */
export async function extractDocumentText(fileName: string, bytes: Buffer): Promise<string> {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw badRequest('لم يتم إرفاق ملف');
  }

  const extension = path.extname(fileName).trim().toLowerCase();
  if (extension === '.pdf') {
    if (!startsWithMagic(bytes, PDF_MAGIC)) throw badRequest('ملف PDF غير صالح');

    try {
      const { getDocumentProxy, extractText } = await loadUnpdf();
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const result = await extractText(pdf, { mergePages: true });
      return Array.isArray(result.text) ? result.text.join('\n') : result.text;
    } catch (error) {
      console.error('pdf_text_extraction_failed', error);
      throw badRequest('تعذّر قراءة نص ملف PDF');
    }
  }

  if (extension === '.docx') {
    if (!startsWithMagic(bytes, DOCX_MAGIC)) throw badRequest('ملف Word غير صالح');
    try {
      const result = await mammoth.extractRawText({ buffer: bytes });
      return result.value;
    } catch {
      throw badRequest('تعذّر قراءة نص ملف Word');
    }
  }

  if (extension === '.txt' || extension === '.md') {
    const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
    if (!text.trim()) throw badRequest('الملف لا يحتوي على نص');
    return text;
  }

  throw badRequest('الملف يجب أن يكون PDF أو DOCX أو صورة يتم قراءتها بالـ OCR');
}
