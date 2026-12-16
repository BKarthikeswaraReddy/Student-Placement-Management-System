'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const env = require('./env');
const { AppError } = require('../middleware/error.middleware');

const MAX_RESUME_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_OFFER_BYTES = 5 * 1024 * 1024; // 5 MB

function assertSafeDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  const stat = fs.lstatSync(dirPath);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`Upload directory path must be a real non-symlink directory: ${dirPath}`);
  }
}

function createUploadPaths(uploadsRoot = env.uploadsDir) {
  const resolvedRoot = path.resolve(uploadsRoot);
  const resumesDir = path.join(resolvedRoot, 'resumes');
  const offersDir = path.join(resolvedRoot, 'offers');
  return {
    UPLOADS_ROOT: resolvedRoot,
    RESUMES_DIR: resumesDir,
    OFFERS_DIR: offersDir,
  };
}

function ensureUploadDirectories(paths) {
  assertSafeDirectory(paths.UPLOADS_ROOT);
  assertSafeDirectory(paths.RESUMES_DIR);
  assertSafeDirectory(paths.OFFERS_DIR);
}

const { UPLOADS_ROOT, RESUMES_DIR, OFFERS_DIR } = createUploadPaths(env.uploadsDir);
ensureUploadDirectories({ UPLOADS_ROOT, RESUMES_DIR, OFFERS_DIR });

const resumeStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      assertSafeDirectory(RESUMES_DIR);
      cb(null, RESUMES_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename: (_req, _file, cb) => {
    cb(null, `${crypto.randomUUID()}.pdf`);
  },
});

const offerStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      assertSafeDirectory(OFFERS_DIR);
      cb(null, OFFERS_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename: (_req, _file, cb) => {
    cb(null, `${crypto.randomUUID()}.pdf`);
  },
});

function pdfFileFilter(_req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();

  if (ext !== '.pdf' || mime !== 'application/pdf') {
    return cb(new AppError('Only PDF files (.pdf with application/pdf MIME type) are allowed.', 400));
  }

  return cb(null, true);
}

const resumeUpload = multer({
  storage: resumeStorage,
  fileFilter: pdfFileFilter,
  limits: {
    fileSize: MAX_RESUME_BYTES,
    files: 1,
  },
});

const offerUpload = multer({
  storage: offerStorage,
  fileFilter: pdfFileFilter,
  limits: {
    fileSize: MAX_OFFER_BYTES,
    files: 1,
  },
});

module.exports = {
  UPLOADS_ROOT,
  RESUMES_DIR,
  OFFERS_DIR,
  MAX_RESUME_BYTES,
  MAX_OFFER_BYTES,
  createUploadPaths,
  ensureUploadDirectories,
  resumeUpload,
  offerUpload,
};
