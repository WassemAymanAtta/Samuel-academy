import './setup';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { extractDocumentText } from '../src/services/documentText';
import { authHeaders } from './helpers';

const app = createApp();

async function reset() {
  await prisma.examAttempt.deleteMany();
  await prisma.lessonProgress.deleteMany();
  await prisma.accessGrant.deleteMany();
  await prisma.paymentRequest.deleteMany();
  await prisma.answerOption.deleteMany();
  await prisma.question.deleteMany();
  await prisma.exam.deleteMany();
  await prisma.product.deleteMany();
  await prisma.lesson.deleteMany();
  await prisma.unit.deleteMany();
  await prisma.course.deleteMany();
  await prisma.subject.deleteMany();
  await prisma.fileAsset.deleteMany();
  await prisma.user.deleteMany();
}

async function fixtures() {
  const admin = await prisma.user.create({
    data: {
      name: 'Admin',
      email: 'admin@import.local',
      passwordHash: await bcrypt.hash('Admin@12345', 4),
      role: 'ADMIN',
    },
  });
  const student = await prisma.user.create({
    data: {
      name: 'Student',
      email: 'student@import.local',
      passwordHash: await bcrypt.hash('Student@12345', 4),
      role: 'STUDENT',
    },
  });
  const subject = await prisma.subject.create({ data: { name: 'Geography', slug: 'geography' } });
  const course = await prisma.course.create({ data: { subjectId: subject.id, title: 'World', slug: 'world' } });
  const unit = await prisma.unit.create({ data: { courseId: course.id, title: 'Unit 1' } });
  const exam = await prisma.exam.create({ data: { unitId: unit.id, title: 'Import target' } });
  return { admin, student, exam };
}

async function login(email: string, password: string): Promise<string> {
  const response = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(response.status, 200);
  return response.body.token as string;
}

/** A minimal but genuinely valid PDF: pdf-parse must find an extractable text layer. */
function pdfWithText(lines: string[]): Buffer {
  const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const content = [
    'BT',
    '/F1 12 Tf',
    '72 720 Td',
    ...lines.flatMap((line, index) => [
      `(${escape(line)}) Tj`,
      ...(index < lines.length - 1 ? ['0 -16 Td'] : []),
    ]),
    'ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];

  let document = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(document));
    document += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(document);
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) document += `${String(offset).padStart(10, '0')} 00000 n \n`;
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(document, 'latin1');
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

/** A smallest-possible DOCX (deflated zip parts) so mammoth can be exercised in-process. */
function docxWithParagraphs(paragraphs: string[]): Buffer {
  const escapeXml = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const parts: Array<[string, string]> = [
    [
      '[Content_Types].xml',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>',
    ],
    [
      '_rels/.rels',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>',
    ],
    [
      'word/document.xml',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        paragraphs.map((text) => `<w:p><w:r><w:t>${escapeXml(text)}</w:t></w:r></w:p>`).join('') +
        '</w:body></w:document>',
    ],
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of parts) {
    const nameBytes = Buffer.from(name);
    const raw = Buffer.from(text, 'utf8');
    const compressed = deflateRawSync(raw);
    const checksum = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    localParts.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

const previewPath = (examId: string, query = '') =>
  `/api/admin/exams/${examId}/questions/import/preview${query}`;
const templatePath = (examId: string, query = '') =>
  `/api/admin/exams/${examId}/questions/import/template${query}`;

describe('Document text extraction runtime safety', { concurrency: false }, () => {
  it('extracts DOCX text without relying on a browser DOMMatrix global', async () => {
    const target = globalThis as { DOMMatrix?: unknown };
    const original = target.DOMMatrix;
    target.DOMMatrix = undefined;
    try {
      const text = await extractDocumentText('questions.docx', docxWithParagraphs(['A: True']));
      assert.match(text, /A: True/);
    } finally {
      target.DOMMatrix = original;
    }
  });

  it('loads PDF text only when a PDF is parsed', async () => {
    const text = await extractDocumentText('questions.pdf', pdfWithText(['CAPITAL TEXT']));
    assert.match(text, /CAPITAL TEXT/);
  });
});

describe('Exam import preview and template endpoints', { concurrency: false }, () => {
  beforeEach(reset);

  it('blocks student tokens on both routes', async () => {
    const f = await fixtures();
    const studentToken = await login(f.student.email, 'Student@12345');

    const preview = await request(app)
      .post(previewPath(f.exam.id))
      .set({ ...authHeaders(studentToken), 'Content-Type': 'application/pdf' })
      .send(pdfWithText(['1. [MCQ] Capital?']));
    assert.equal(preview.status, 403);

    const template = await request(app).get(templatePath(f.exam.id, '?type=MCQ')).set(authHeaders(studentToken));
    assert.equal(template.status, 403);
  });

  it('previews one MCQ extracted from a PDF text layer', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');
    const pdf = pdfWithText([
      '1. [MCQ] What is the capital of Egypt?',
      'A) Cairo*',
      'B) Giza',
      'E: Cairo is the capital.',
      'P: 2',
    ]);

    const response = await request(app)
      .post(previewPath(f.exam.id, '?fileName=questions.pdf&type=MCQ'))
      .set({ ...authHeaders(adminToken), 'Content-Type': 'application/pdf' })
      .send(pdf);

    assert.equal(response.status, 200);
    assert.equal(response.body.questions.length, 1);
    assert.equal(response.body.questions[0].row, 1);
    assert.equal(response.body.questions[0].type, 'MCQ');
    assert.equal(response.body.questions[0].prompt, 'What is the capital of Egypt?');
    assert.equal(response.body.questions[0].points, 2);
    assert.equal(response.body.questions[0].options[0].isCorrect, true);
    assert.deepEqual(response.body.issues, []);
    assert.deepEqual(response.body.warnings, []);
  });

  it('previews one MCQ extracted from a DOCX text layer', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');
    const docx = docxWithParagraphs([
      '1. [MCQ] What is the capital of Egypt?',
      'A) Cairo*',
      'B) Giza',
    ]);

    const response = await request(app)
      .post(previewPath(f.exam.id, '?fileName=questions.docx&type=MCQ'))
      .set({
        ...authHeaders(adminToken),
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })
      .send(docx);

    assert.equal(response.status, 200);
    assert.equal(response.body.questions.length, 1);
    assert.equal(response.body.questions[0].row, 1);
    assert.equal(response.body.questions[0].prompt, 'What is the capital of Egypt?');
    assert.equal(response.body.questions[0].options[0].isCorrect, true);
    assert.deepEqual(response.body.issues, []);
  });

  it('rejects a buffer without PDF or DOCX magic bytes', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');

    const response = await request(app)
      .post(previewPath(f.exam.id, '?fileName=questions.pdf'))
      .set({ ...authHeaders(adminToken), 'Content-Type': 'application/pdf' })
      .send(Buffer.from('not really a pdf'));

    assert.equal(response.status, 400);
    assert.match(response.body.error.message, /PDF/);
  });

  it('serves a plain-text template for a valid type', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');

    const response = await request(app)
      .get(templatePath(f.exam.id, '?type=TRUE_FALSE'))
      .set(authHeaders(adminToken));

    assert.equal(response.status, 200);
    assert.match(response.headers['content-type'] as string, /^text\/plain/);
    assert.match(response.text, /A: True/);
    assert.match(response.text, /\[TF\]/);
  });

  it('rejects an unknown question type', async () => {    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');

    const template = await request(app).get(templatePath(f.exam.id, '?type=BOGUS')).set(authHeaders(adminToken));
    assert.equal(template.status, 400);

    const preview = await request(app)
      .post(previewPath(f.exam.id, '?fileName=questions.pdf&type=BOGUS'))
      .set({ ...authHeaders(adminToken), 'Content-Type': 'application/pdf' })
      .send(pdfWithText(['1. [MCQ] Capital?', 'A) Cairo*', 'B) Giza']));
    assert.equal(preview.status, 400);
  });

  it('accepts text produced by client-side OCR', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');

    const response = await request(app)
      .post(previewPath(f.exam.id, '?fileName=ocr.txt&type=MCQ'))
      .set({ ...authHeaders(adminToken), 'Content-Type': 'text/plain; charset=utf-8' })
      .send(Buffer.from('1. [MCQ] ما عاصمة مصر؟\nأ) القاهرة\nب) الجيزة\nالإجابة: أ', 'utf8'));

    assert.equal(response.status, 200);
    assert.equal(response.body.questions.length, 1);
    assert.equal(response.body.questions[0].prompt, 'ما عاصمة مصر؟');
    assert.equal(response.body.questions[0].options[0].isCorrect, true);
  });
});
