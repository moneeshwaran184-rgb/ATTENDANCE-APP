import { Capacitor } from '@capacitor/core';
import type { ImportRow } from '../types';
import { parseOcrLinesToRows, parsePlainTextRoster } from './importer';

export interface PdfImportProgress {
  stage: 'loading' | 'extracting_text' | 'rendering' | 'ocr' | 'done';
  message: string;
  currentPage: number;
  totalPages: number;
  percent: number;
}

export interface PdfImportResult {
  mode: 'embedded_text' | 'ocr' | 'hybrid';
  pagesProcessed: number;
  pagesWithEmbeddedText: number;
  pagesOcred: number;
  rows: ImportRow[];
  blankRowsRemoved: number;
  headingsDetected: number;
  warnings: string[];
}

const MAX_PDF_BYTES = 35 * 1024 * 1024; // 35 MB safety guard

/**
 * Group PDF.js text items into reading-order lines (top to bottom, left to right).
 */
export function groupPdfTextItemsIntoLines(
  items: Array<{ str?: string; transform?: number[]; hasEOL?: boolean }>,
): string[] {
  const entries = items
    .filter((item) => typeof item.str === 'string' && item.str.trim().length > 0 && Array.isArray(item.transform))
    .map((item) => ({
      str: item.str!.trim(),
      x: item.transform![4] ?? 0,
      y: item.transform![5] ?? 0,
    }));

  if (entries.length === 0) return [];

  // Sort by Y descending (PDF coordinates start at bottom-left), then X ascending
  entries.sort((a, b) => {
    const yDiff = b.y - a.y;
    if (Math.abs(yDiff) > 4.5) return yDiff;
    return a.x - b.x;
  });

  const grouped: Array<{ y: number; tokens: Array<{ x: number; str: string }> }> = [];
  for (const e of entries) {
    const last = grouped[grouped.length - 1];
    if (last && Math.abs(last.y - e.y) <= 4.5) {
      last.tokens.push({ x: e.x, str: e.str });
    } else {
      grouped.push({ y: e.y, tokens: [{ x: e.x, str: e.str }] });
    }
  }

  return grouped.map((g) => {
    g.tokens.sort((a, b) => a.x - b.x);
    return g.tokens.map((t) => t.str).join(' ').replace(/\s+/g, ' ').trim();
  });
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const err = new Error('Import canceled by user.');
    err.name = 'AbortError';
    throw err;
  }
}

/**
 * Process a PDF strictly on-device:
 * 1. Extract embedded text using local PDF.js worker.
 * 2. For pages without usable text (or when forceOcr is true), render to an in-memory canvas
 *    and run local Tesseract.js OCR using bundled worker/WASM/traineddata from /tesseract/.
 * 3. Immediately release canvas buffers after each page — nothing is saved or uploaded.
 */
export async function processPdfLocally(
  file: File,
  options: {
    forceOcr?: boolean;
    onProgress?: (progress: PdfImportProgress) => void;
    signal?: AbortSignal;
  } = {},
): Promise<PdfImportResult> {
  if (file.size === 0) {
    throw new Error('This PDF file is empty.');
  }
  if (file.size > MAX_PDF_BYTES) {
    throw new Error(
      `This PDF is ${(file.size / (1024 * 1024)).toFixed(1)} MB. For smooth on-device processing, please use a PDF under 35 MB or split it into smaller files.`,
    );
  }

  options.onProgress?.({
    stage: 'loading',
    message: 'Opening PDF locally on your device…',
    currentPage: 0,
    totalPages: 0,
    percent: 4,
  });

  const pdfjs = await import('pdfjs-dist');
  // Point strictly to the locally bundled worker — zero CDN calls
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

  const arrayBuffer = await file.arrayBuffer();
  throwIfAborted(options.signal);

  let pdfDoc: import('pdfjs-dist').PDFDocumentProxy;
  try {
    pdfDoc = await pdfjs.getDocument({
      data: new Uint8Array(arrayBuffer),
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
    }).promise;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (/password/i.test(message)) {
      throw new Error('This PDF is password-protected. Please unlock it or export an unprotected copy first.');
    }
    throw new Error('This PDF appears to be corrupted or unsupported. Try another PDF, CSV, or manual entry.');
  }

  const totalPages = pdfDoc.numPages;
  const warnings: string[] = [];
  if (totalPages === 0) {
    throw new Error('This PDF has no pages.');
  }

  const allRows: ImportRow[] = [];
  let blankRowsRemoved = 0;
  let headingsDetected = 0;
  let pagesWithEmbeddedText = 0;
  let pagesOcred = 0;

  let ocrWorker: import('tesseract.js').Worker | null = null;

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      throwIfAborted(options.signal);
      const page = await pdfDoc.getPage(pageNum);

      let embeddedLines: string[] = [];
      if (!options.forceOcr) {
        options.onProgress?.({
          stage: 'extracting_text',
          message: `Checking embedded text on page ${pageNum} of ${totalPages}…`,
          currentPage: pageNum,
          totalPages,
          percent: Math.round(((pageNum - 0.8) / totalPages) * 100),
        });
        const textContent = await page.getTextContent();
        embeddedLines = groupPdfTextItemsIntoLines(
          textContent.items as Array<{ str?: string; transform?: number[]; hasEOL?: boolean }>,
        );
      }

      const usableText = embeddedLines.join(' ').replace(/[^A-Za-z]/g, '').length >= 10;

      if (!options.forceOcr && usableText) {
        pagesWithEmbeddedText++;
        const parsed = parsePlainTextRoster(embeddedLines.join('\n'), {
          includeDetectedHeadings: false,
          sourcePage: pageNum,
        });
        allRows.push(...parsed.rows);
        blankRowsRemoved += parsed.blankRowsRemoved;
        headingsDetected += parsed.headingsDetected;
      } else {
        // Render page to temporary in-memory canvas and run 100% local OCR
        options.onProgress?.({
          stage: 'rendering',
          message: `Rendering scanned page ${pageNum} of ${totalPages} locally…`,
          currentPage: pageNum,
          totalPages,
          percent: Math.round(((pageNum - 0.6) / totalPages) * 100),
        });

        const baseViewport = page.getViewport({ scale: 1 });
        // Target ~1450px width (max 2.0x) to reduce temporary canvas RAM on budget Android phones
        // while keeping printed text crisp for LSTM OCR
        const scale = Math.min(2.0, Math.max(1.25, 1450 / Math.max(baseViewport.width, 600)));
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          throw new Error('Could not initialize local canvas rendering for OCR.');
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport }).promise;
        throwIfAborted(options.signal);

        // Simple light grayscale contrast boost for low-contrast phone scans
        preprocessCanvasForOcr(ctx, canvas.width, canvas.height);

        if (!ocrWorker) {
          options.onProgress?.({
            stage: 'ocr',
            message: 'Loading local on-device OCR engine (first page only)…',
            currentPage: pageNum,
            totalPages,
            percent: Math.round(((pageNum - 0.45) / totalPages) * 100),
          });
          ocrWorker = await createLocalOcrWorker();
        }

        options.onProgress?.({
          stage: 'ocr',
          message: `Reading text from scanned page ${pageNum} of ${totalPages} on-device…`,
          currentPage: pageNum,
          totalPages,
          percent: Math.round(((pageNum - 0.25) / totalPages) * 100),
        });

        const { data } = await ocrWorker.recognize(canvas);
        throwIfAborted(options.signal);

        pagesOcred++;

        // Immediately release temporary page image buffer
        canvas.width = 0;
        canvas.height = 0;

        const ocrLines: Array<{ text: string; confidence: number; pageNumber: number }> = [];
        const rawLines = (data as unknown as { lines?: Array<{ text: string; confidence: number }> }).lines;
        if (Array.isArray(rawLines) && rawLines.length > 0) {
          for (const line of rawLines) {
            ocrLines.push({
              text: line.text ?? '',
              confidence: typeof line.confidence === 'number' ? line.confidence : data.confidence ?? 0,
              pageNumber: pageNum,
            });
          }
        } else if (data.text) {
          for (const text of data.text.split(/\r?\n/)) {
            ocrLines.push({
              text,
              confidence: data.confidence ?? 0,
              pageNumber: pageNum,
            });
          }
        }

        const parsed = parseOcrLinesToRows(ocrLines);
        allRows.push(...parsed.rows);
        blankRowsRemoved += parsed.blankRowsRemoved;
        headingsDetected += parsed.headingsDetected;
      }

      page.cleanup();
      // Yield to main thread between pages so progress updates and Cancel stay responsive on slow CPUs
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    if (ocrWorker) {
      await ocrWorker.terminate().catch(() => {});
    }
    await pdfDoc.destroy().catch(() => {});
  }

  options.onProgress?.({
    stage: 'done',
    message: 'Finished reading PDF. Please review every extracted row.',
    currentPage: totalPages,
    totalPages,
    percent: 100,
  });

  if (pagesOcred > 0) {
    warnings.push(
      'Printed-text OCR was used on scanned pages. Handwritten names and skewed scans may need manual correction before saving.',
    );
  }

  const mode: PdfImportResult['mode'] =
    pagesOcred === 0 ? 'embedded_text' : pagesWithEmbeddedText === 0 ? 'ocr' : 'hybrid';

  return {
    mode,
    pagesProcessed: totalPages,
    pagesWithEmbeddedText,
    pagesOcred,
    rows: allRows,
    blankRowsRemoved,
    headingsDetected,
    warnings,
  };
}

function preprocessCanvasForOcr(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  try {
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;
    // Gentle contrast enhancement in grayscale (no harsh binarization so anti-aliased scans remain crisp)
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const contrasted = Math.max(0, Math.min(255, (lum - 128) * 1.35 + 128));
      data[i] = contrasted;
      data[i + 1] = contrasted;
      data[i + 2] = contrasted;
    }
    ctx.putImageData(imgData, 0, 0);
  } catch {
    // Non-fatal; proceed with original rendering
  }
}

/**
 * Create a Tesseract.js worker configured strictly to use bundled local files under /tesseract/.
 * Never contacts remote CDNs.
 */
async function createLocalOcrWorker(): Promise<import('tesseract.js').Worker> {
  const { createWorker } = await import('tesseract.js');
  const origin = window.location.origin;
  // Android aapt2 strips ".gz" and stores eng.traineddata uncompressed in APK assets,
  // while the web/PWA serves eng.traineddata.gz to keep offline precache smaller.
  const useGzip = !Capacitor.isNativePlatform();

  try {
    const worker = await createWorker('eng', 1, {
      workerPath: `${origin}/tesseract/worker.min.js`,
      corePath: `${origin}/tesseract/core`,
      langPath: `${origin}/tesseract/lang-data`,
      gzip: useGzip,
      workerBlobURL: false,
      logger: () => {},
    });
    return worker;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Local offline OCR engine could not start (${detail}). Make sure the offline OCR assets were copied with "npm run prepare:assets", or use CSV/TXT/manual paste instead.`,
    );
  }
}
