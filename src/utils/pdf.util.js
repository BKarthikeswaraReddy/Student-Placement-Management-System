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

function isPathStrictlyInsideDir(baseDir, targetPath) {
  const normBase = path.resolve(baseDir);
  const normTarget = path.resolve(targetPath);
  const rel = path.relative(normBase, normTarget);
  if (!rel || rel === '.' || rel === '..') return false;
  if (rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return false;
  return true;
}

/**
 * Validates a stored PDF filename/relative path, rejects traversal and symlinks,
 * and confirms via fs.promises.realpath() that the file resides strictly inside allowedDir.
 */
async function resolveContainedRealPdfPath(storedValue, allowedDir, expectedPrefix = '') {
  if (typeof storedValue !== 'string') {
    return { ok: false, reason: 'invalid' };
  }

  let candidateName = storedValue.trim();
  if (!candidateName || candidateName.length > 255) {
    return { ok: false, reason: 'invalid' };
  }

  if (
    candidateName.includes('\0') ||
    candidateName.includes('..') ||
    candidateName.includes('\\') ||
    candidateName.includes(':')
  ) {
    return { ok: false, reason: 'invalid' };
  }

  if (expectedPrefix && candidateName.startsWith(expectedPrefix)) {
    candidateName = candidateName.slice(expectedPrefix.length);
  }

  if (
    !candidateName ||
    candidateName.includes('/') ||
    path.basename(candidateName) !== candidateName ||
    !candidateName.toLowerCase().endsWith('.pdf')
  ) {
    return { ok: false, reason: 'invalid' };
  }

  const baseDir = path.resolve(allowedDir);
  const resolved = path.resolve(baseDir, candidateName);
  if (!isPathStrictlyInsideDir(baseDir, resolved)) {
    return { ok: false, reason: 'invalid' };
  }

  let linkStat;
  try {
    linkStat = await fs.promises.lstat(resolved);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { ok: false, reason: 'not_found' };
    }
    return { ok: false, reason: 'invalid' };
  }

  if (linkStat.isSymbolicLink() || !linkStat.isFile()) {
    return { ok: false, reason: 'invalid' };
  }

  let realBase;
  let realTarget;
  try {
    realBase = await fs.promises.realpath(baseDir);
    realTarget = await fs.promises.realpath(resolved);
  } catch {
    return { ok: false, reason: 'not_found' };
  }

  if (!isPathStrictlyInsideDir(realBase, realTarget)) {
    return { ok: false, reason: 'invalid' };
  }

  try {
    await fs.promises.access(realTarget, fs.constants.R_OK);
  } catch {
    return { ok: false, reason: 'not_found' };
  }

  return { ok: true, realPath: realTarget };
}

module.exports = {
  verifyPdfMagicBytes,
  isPathStrictlyInsideDir,
  resolveSafeResumePath,
  resolveSafeOfferPath,
  resolveContainedRealPdfPath,
  safeUnlinkPath,
  safeUnlinkResume,
  safeUnlinkOffer,
  sanitizeDownloadFilename,
};
