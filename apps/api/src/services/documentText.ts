import path from 'node:path';
import mammoth from 'mammoth';
import { badRequest } from '../lib/errors';

type PdfParseModule = typeof import('pdf-parse');
let pdfParseModulePromise: Promise<PdfParseModule> | undefined;

/**
 * Vercel bundles this API as CommonJS. A static `pdf-parse` import resolves to
 * the package's CJS entry, which eagerly executes browser canvas code and throws
 * `ReferenceError: DOMMatrix is not defined` before any route can run. Resolve
 * the package's ESM entry with a runtime-native `import()` only when a PDF is
 * actually parsed; `require.resolve` stays as a bundler dependency hint and does
 * not execute the module.
 */
function loadPdfParse(): Promise<PdfParseModule> {
  if (!pdfParseModulePromise) {
    void require.resolve('pdf-parse');
    pdfParseModulePromise = new Function('specifier', 'return import(specifier)')(
      'pdf-parse',
    ) as Promise<PdfParseModule>;
  }
  return pdfParseModulePromise;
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

    let parser: import('pdf-parse').PDFParse | undefined;
    try {
      const { PDFParse } = await loadPdfParse();
      parser = new PDFParse({ data: bytes });
      const result = await parser.getText({ pageJoiner: '\n' });
      return result.text;
    } catch {
      throw badRequest('تعذّر قراءة نص ملف PDF');
    } finally {
      await parser?.destroy().catch(() => undefined);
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

  throw badRequest('الملف يجب أن يكون PDF أو DOCX');
}
