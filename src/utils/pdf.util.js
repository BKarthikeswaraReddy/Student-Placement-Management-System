'use strict';

const fs = require('fs');
const path = require('path');
const { RESUMES_DIR, OFFERS_DIR } = require('../config/upload');

const PDF_MAGIC = '%PDF-';

/**
 * Verifies the first 5 bytes of a file match the `%PDF-` signature.
 */
async function verifyPdfMagicBytes(filePath) {
  let handle;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const buffer = Buffer.alloc(5);
    const { bytesRead } = await handle.read(buffer, 0, 5, 0);
    return bytesRead === 5 && buffer.toString('ascii') === PDF_MAGIC;
  } catch {
    return false;
  } finally {
    if (handle) {
      await handle.close();
    }
  }
}

/**
 * Resolves a stored resume filename strictly inside RESUMES_DIR to prevent path traversal.
 */
function resolveSafeResumePath(storedFilename) {
  const safeBase = path.basename(String(storedFilename || ''));
  const resolved = path.resolve(RESUMES_DIR, safeBase);
  if (!safeBase || !resolved.startsWith(RESUMES_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

/**
 * Resolves an offer letter path/filename strictly inside OFFERS_DIR to prevent path traversal.
 */
function resolveSafeOfferPath(storedPathOrName) {
  const safeBase = path.basename(String(storedPathOrName || ''));
  const resolved = path.resolve(OFFERS_DIR, safeBase);
  if (!safeBase || !resolved.startsWith(OFFERS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

async function safeUnlinkPath(filePath) {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
  }
}

async function safeUnlinkResume(storedFilename) {
  const safePath = resolveSafeResumePath(storedFilename);
  if (!safePath) return;
  await safeUnlinkPath(safePath);
}

async function safeUnlinkOffer(storedPathOrName) {
  const safePath = resolveSafeOfferPath(storedPathOrName);
  if (!safePath) return;
  await safeUnlinkPath(safePath);
}

function sanitizeDownloadFilename(originalFilename) {
  const base = path.basename(String(originalFilename || 'resume.pdf'));
  const cleaned = base.replace(/[^\w.\- ()]/g, '_').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'resume.pdf';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

module.exports = {
  verifyPdfMagicBytes,
  resolveSafeResumePath,
  resolveSafeOfferPath,
  safeUnlinkPath,
  safeUnlinkResume,
  safeUnlinkOffer,
  sanitizeDownloadFilename,
};
