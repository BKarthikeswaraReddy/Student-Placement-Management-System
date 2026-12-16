'use strict';

const fs = require('fs');
const path = require('path');
const { RESUMES_DIR, MAX_RESUME_BYTES } = require('../config/upload');
const { resolveSafeResumePath } = require('../utils/pdf.util');
const { AppError } = require('../middleware/error.middleware');

const PDF_MAGIC_ASCII = '%PDF-';
const MAX_PDF_PAGES = 15;
const MAX_EXTRACTED_CHARS = 100000;
const PDF_PARSE_TIMEOUT_MS = 10000;
const READ_CHUNK_BYTES = 64 * 1024;

let pdfjsLibPromise = null;

async function loadPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsLibPromise;
}

/**
 * Platform-safe containment check using path.relative().
 * Handles Windows drive-letter casing and rejects identical dir, parent escapes,
 * or cross-drive paths.
 */
function isPathStrictlyInsideDir(baseDir, targetPath) {
  const normBase = path.resolve(baseDir);
  const normTarget = path.resolve(targetPath);
  const rel = path.relative(normBase, normTarget);
  if (!rel || rel === '.' || rel === '..') return false;
  if (rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return false;
  return true;
}

/**
 * Strictly validates a stored resume filename and resolves it inside allowedDir.
 * Rejects path traversal tokens, separators, null bytes, drive letters,
 * non-.pdf extensions, and anything resolving outside allowedDir.
 */
function resolveStrictResumePath(storedFilename, allowedDir = RESUMES_DIR) {
  if (typeof storedFilename !== 'string') return null;
  const raw = storedFilename.trim();
  if (!raw || raw.length > 255) return null;

  if (
    raw.includes('\0') ||
    raw.includes('/') ||
    raw.includes('\\') ||
    raw.includes('..') ||
    raw.includes(':')
  ) {
    return null;
  }

  if (path.basename(raw) !== raw) return null;
  if (!raw.toLowerCase().endsWith('.pdf')) return null;

  const baseDir = path.resolve(allowedDir);
  const defaultResumesDir = path.resolve(RESUMES_DIR);

  if (
    process.platform === 'win32'
      ? baseDir.toLowerCase() === defaultResumesDir.toLowerCase()
      : baseDir === defaultResumesDir
  ) {
    const safeViaUtil = resolveSafeResumePath(raw);
    if (!safeViaUtil || !isPathStrictlyInsideDir(defaultResumesDir, safeViaUtil)) {
      return null;
    }
    return safeViaUtil;
  }

  const resolved = path.resolve(baseDir, raw);
  if (!isPathStrictlyInsideDir(baseDir, resolved)) return null;
  return resolved;
}

function hasPdfMagicBytesBuffer(buffer) {
  if (!buffer || buffer.byteLength < 5) return false;
  const header = Buffer.from(buffer.buffer, buffer.byteOffset, 5).toString('ascii');
  return header === PDF_MAGIC_ASCII;
}

async function withTimeout(promise, timeoutMs, onTimeout) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          if (typeof onTimeout === 'function') {
            try {
              onTimeout();
            } catch {}
          }
          reject(
            new AppError(
              'PDF resume parsing timed out because the document is too complex. Please upload a simpler text-based PDF.',
              422
            )
          );
        }, timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Reads at most `maxBytes + 1` bytes from an already-opened file handle.
 * Guarantees bounded memory allocation and prevents TOCTOU size growth.
 */
async function readBoundedBufferFromHandle(handle, maxBytes = MAX_RESUME_BYTES) {
  const hardCap = maxBytes + 1;
  const chunks = [];
  let totalRead = 0;

  while (totalRead < hardCap) {
    const remaining = hardCap - totalRead;
    const chunkSize = Math.min(READ_CHUNK_BYTES, remaining);
    const buf = Buffer.allocUnsafe(chunkSize);
    const { bytesRead } = await handle.read(buf, 0, chunkSize, totalRead);
    if (bytesRead <= 0) break;
    chunks.push(bytesRead === chunkSize ? buf : buf.subarray(0, bytesRead));
    totalRead += bytesRead;
  }

  if (totalRead === 0) {
    throw new AppError('Resume PDF file is empty.', 400);
  }
  if (totalRead > maxBytes) {
    throw new AppError('Resume file exceeds the maximum allowed 2 MB size limit.', 400);
  }

  return Buffer.concat(chunks, totalRead);
}

/**
 * Extracts text deterministically from a PDF Buffer using pdfjs-dist with strict
 * page, character, size, and asynchronous timeout safeguards.
 *
 * Limitation: A JavaScript timer cannot preempt synchronous single-tick CPU work
 * on Node's main event loop; protection against complex PDFs combines bounded
 * input size (2 MB), MAX_PDF_PAGES (15), MAX_EXTRACTED_CHARS (100,000),
 * asynchronous timeout cancellation, and per-user rate limiting.
 */
async function extractTextFromPdfBuffer(
  buffer,
  {
    maxPages = MAX_PDF_PAGES,
    maxChars = MAX_EXTRACTED_CHARS,
    timeoutMs = PDF_PARSE_TIMEOUT_MS,
    pdfjsLoader = loadPdfJs,
  } = {}
) {
  if (!buffer || !(Buffer.isBuffer(buffer) || buffer instanceof Uint8Array)) {
    throw new AppError('Resume file content is invalid.', 400);
  }

  if (buffer.byteLength === 0) {
    throw new AppError('Resume PDF file is empty.', 400);
  }

  if (buffer.byteLength > MAX_RESUME_BYTES) {
    throw new AppError('Resume file exceeds the maximum allowed 2 MB size limit.', 400);
  }

  if (!hasPdfMagicBytesBuffer(buffer)) {
    throw new AppError('Resume file is not a valid PDF document.', 400);
  }

  const pdfjsLib = await pdfjsLoader();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
    password: '',
    useSystemFonts: false,
    disableFontFace: true,
    isEvalSupported: false,
    useWorkerFetch: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    verbosity: pdfjsLib.VerbosityLevel ? pdfjsLib.VerbosityLevel.ERRORS : 0,
  });

  // Prevent unhandled rejection if loadingTask fails after timeout cancellation
  if (loadingTask && loadingTask.promise && typeof loadingTask.promise.catch === 'function') {
    loadingTask.promise.catch(() => {});
  }

  let pdfDoc = null;
  let aborted = false;
  let destroyPromise = null;

  const safeDestroy = () => {
    if (destroyPromise) return destroyPromise;
    destroyPromise = (async () => {
      if (pdfDoc && typeof pdfDoc.destroy === 'function') {
        try {
          await Promise.resolve(pdfDoc.destroy());
        } catch {}
      } else if (loadingTask && typeof loadingTask.destroy === 'function') {
        try {
          await Promise.resolve(loadingTask.destroy());
        } catch {}
      }
    })();
    destroyPromise.catch(() => {});
    return destroyPromise;
  };

  try {
    const extraction = (async () => {
      pdfDoc = await loadingTask.promise;
      if (aborted) return null;

      const pageCount = Number(pdfDoc.numPages || 0);
      if (pageCount <= 0) {
        throw new AppError('Resume PDF contains no readable pages.', 422);
      }

      const pagesToParse = Math.min(pageCount, Math.max(1, maxPages));
      const truncatedByPageLimit = pageCount > pagesToParse;
      let truncatedByCharLimit = false;
      const chunks = [];
      let totalChars = 0;
      let pagesParsed = 0;

      for (let pageNum = 1; pageNum <= pagesToParse; pageNum += 1) {
        if (aborted) break;
        const page = await pdfDoc.getPage(pageNum);
        if (aborted) break;
        const textContent = await page.getTextContent();
        if (aborted) break;

        pagesParsed += 1;
        const pageParts = [];

        for (const item of textContent.items || []) {
          if (typeof item.str !== 'string') continue;
          const piece = item.str;
          if (!piece) continue;
          pageParts.push(piece);
          if (item.hasEOL) {
            pageParts.push('\n');
          } else {
            pageParts.push(' ');
          }
        }

        const pageText = pageParts.join('').replace(/[ \t]+\n/g, '\n').trim();
        if (pageText) {
          const remaining = maxChars - totalChars;
          if (remaining <= 0) {
            truncatedByCharLimit = true;
            break;
          }
          if (pageText.length > remaining) {
            chunks.push(pageText.slice(0, remaining));
            totalChars = maxChars;
            truncatedByCharLimit = true;
            break;
          }
          chunks.push(pageText);
          totalChars += pageText.length;
        }
      }

      if (aborted) return null;

      const text = chunks.join('\n\n').replace(/\r\n/g, '\n').trim();
      const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;

      return {
        text,
        pageCount,
        pagesParsed,
        truncatedByPageLimit,
        truncatedByCharLimit,
        charCount: text.length,
        wordCount,
      };
    })();

    // Attach rejection handler BEFORE racing so late post-timeout rejections never become unhandled
    extraction.catch(() => {});

    return await withTimeout(extraction, timeoutMs, () => {
      aborted = true;
      safeDestroy();
    });
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(
      'Unable to parse PDF resume. The file may be corrupted, password-protected, or unsupported.',
      422
    );
  } finally {
    await safeDestroy();
  }
}

/**
 * Validates ownership-checked resume path, filesystem boundaries, single-handle
 * regular-file stat, bounded <= 2 MB read, and %PDF- magic bytes from the same
 * opened file handle before extracting bounded text. Never leaks local paths.
 */
async function extractResumePdfText(
  storedFilename,
  {
    allowedDir = RESUMES_DIR,
    maxPages = MAX_PDF_PAGES,
    maxChars = MAX_EXTRACTED_CHARS,
    timeoutMs = PDF_PARSE_TIMEOUT_MS,
  } = {}
) {
  const safePath = resolveStrictResumePath(storedFilename, allowedDir);
  if (!safePath) {
    throw new AppError('Resume file path is invalid.', 400);
  }

  let lstatInfo;
  try {
    lstatInfo = await fs.promises.lstat(safePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new AppError('Resume file could not be found on the server.', 404);
    }
    throw new AppError('Unable to access resume file on the server.', 500);
  }

  if (lstatInfo.isSymbolicLink() || !lstatInfo.isFile()) {
    throw new AppError('Resume file path is invalid.', 400);
  }

  // Defense-in-depth: confirm realpath stays strictly inside allowedDir
  try {
    const [realBase, realTarget] = await Promise.all([
      fs.promises.realpath(path.resolve(allowedDir)),
      fs.promises.realpath(safePath),
    ]);
    if (!isPathStrictlyInsideDir(realBase, realTarget)) {
      throw new AppError('Resume file path is invalid.', 400);
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('Resume file path is invalid.', 400);
  }

  let handle = null;
  let buffer;
  try {
    handle = await fs.promises.open(safePath, fs.constants.O_RDONLY);
    const fstat = await handle.stat();

    if (!fstat.isFile()) {
      throw new AppError('Resume file path is invalid.', 400);
    }

    if (fstat.size === 0) {
      throw new AppError('Resume PDF file is empty.', 400);
    }

    if (fstat.size > MAX_RESUME_BYTES) {
      throw new AppError('Resume file exceeds the maximum allowed 2 MB size limit.', 400);
    }

    buffer = await readBoundedBufferFromHandle(handle, MAX_RESUME_BYTES);
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err && err.code === 'ENOENT') {
      throw new AppError('Resume file could not be found on the server.', 404);
    }
    throw new AppError('Unable to read resume file on the server.', 500);
  } finally {
    if (handle) {
      try {
        await handle.close();
      } catch {}
    }
  }

  if (!hasPdfMagicBytesBuffer(buffer)) {
    throw new AppError('Resume file is not a valid PDF document.', 400);
  }

  return extractTextFromPdfBuffer(buffer, { maxPages, maxChars, timeoutMs });
}

module.exports = {
  MAX_RESUME_BYTES,
  MAX_PDF_PAGES,
  MAX_EXTRACTED_CHARS,
  PDF_PARSE_TIMEOUT_MS,
  isPathStrictlyInsideDir,
  resolveStrictResumePath,
  hasPdfMagicBytesBuffer,
  readBoundedBufferFromHandle,
  extractTextFromPdfBuffer,
  extractResumePdfText,
};
