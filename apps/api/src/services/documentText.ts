import path from 'node:path';
import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';
import { badRequest } from '../lib/errors';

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

    let parser: PDFParse | undefined;
    try {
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
