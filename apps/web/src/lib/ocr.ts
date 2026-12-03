/**
 * Extract readable text from the files a teacher uploads (PDF, scanned PDF or a
 * photo). PDFs that already carry a text layer are read directly; pages without
 * one are rasterised and passed to Tesseract. Everything runs in the browser:
 * Vercel cannot render PDF pages (no native canvas) and the source file never
 * has to fit the 4.5 MB serverless request limit — only the extracted text does.
 */

export interface OcrProgress {
  message: string;
  /** 0..1 when the engine reports it, otherwise a coarse step value. */
  progress: number;
}

export interface ExtractedDocument {
  text: string;
  pages: number;
  usedOcr: boolean;
}

const OCR_LANGUAGES = 'ara+eng';
const MIN_TEXT_LAYER_CHARS = 40;

type PdfTextItem = { str?: string; hasEOL?: boolean };
type PdfPage = {
  getTextContent: () => Promise<{ items: PdfTextItem[] }>;
  getViewport: (options: { scale: number }) => { width: number; height: number };
  render: (options: Record<string, unknown>) => { promise: Promise<void> };
  cleanup: () => void;
};
type PdfDocument = {
  numPages: number;
  getPage: (page: number) => Promise<PdfPage>;
  destroy: () => Promise<void>;
};

async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('تعذّر تحويل صفحة PDF إلى صورة'));
    }, 'image/png');
  });
}

/** Rebuild readable lines from the PDF text layer (pdf.js gives one item per run). */
function joinTextItems(items: PdfTextItem[]): string {
  let text = '';
  for (const item of items) {
    const value = typeof item.str === 'string' ? item.str : '';
    text += value;
    text += item.hasEOL ? '\n' : ' ';
  }
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function isImageFile(file: File): boolean {
  return /^image\//i.test(file.type) || /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(file.name);
}

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

export function needsClientExtraction(file: File): boolean {
  return isPdfFile(file) || isImageFile(file);
}

/**
 * OCR a PDF or an image and return plain text. Progress is reported for the UI so
 * the teacher sees that a long scan is still working.
 */
export async function extractTextLocally(
  file: File,
  onProgress?: (progress: OcrProgress) => void,
): Promise<ExtractedDocument> {
  const { createWorker } = await import('tesseract.js');

  let pageCount = 1;
  const state: { worker?: ReturnType<typeof createWorker> } = {};
  let usedOcr = false;

  const report = (message: string, progress: number) => onProgress?.({ message, progress });

  const ensureWorker = async () => {
    if (!state.worker) {
      report('تجهيز محرّك القراءة الضوئية (OCR)…', 0.05);
      state.worker = createWorker(OCR_LANGUAGES, 1, {
        logger: (entry: { status?: string; progress?: number }) => {
          if (entry.status === 'recognizing text' && typeof entry.progress === 'number') {
            report('جارٍ قراءة الصفحة ضوئيًا…', entry.progress);
          }
        },
      });
    }
    return state.worker;
  };

  try {
    if (isPdfFile(file)) {
      const pdfjs = await loadPdfjs();
      report('فتح ملف PDF…', 0.02);
      const data = new Uint8Array(await file.arrayBuffer());
      const document = (await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false })
        .promise) as unknown as PdfDocument;
      pageCount = document.numPages;

      const pieces: string[] = [];
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const content = await page.getTextContent();
        const layer = joinTextItems(content.items);

        if (layer.replace(/\s/g, '').length >= MIN_TEXT_LAYER_CHARS) {
          pieces.push(layer);
          page.cleanup();
          continue;
        }

        usedOcr = true;
        report(`قراءة الصفحة ${pageNumber} من ${document.numPages} بالـ OCR…`, 0.15);
        const viewport = page.getViewport({ scale: 2 });
        const canvas = window.document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('المتصفح لا يدعم قراءة الصفحات كصور');
        await page.render({ canvasContext: context, viewport, canvas }).promise;
        const blob = await canvasToBlob(canvas);
        page.cleanup();

        const worker = await ensureWorker();
        const { data: result } = await worker.recognize(blob);
        pieces.push(result.text);
      }

      await document.destroy();
      return { text: pieces.join('\n\n').trim(), pages: pageCount, usedOcr };
    }

    usedOcr = true;
    report('قراءة الصورة بالـ OCR…', 0.1);
    const worker = await ensureWorker();
    const { data: result } = await worker.recognize(file);
    return { text: result.text.trim(), pages: 1, usedOcr: true };
  } finally {
    if (state.worker) {
      const worker = await state.worker.catch(() => null);
      await worker?.terminate().catch(() => undefined);
    }
  }
}
