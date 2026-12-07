'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { AppError } = require('../middleware/error.middleware');

const UPLOADS_ROOT = path.resolve(__dirname, '../../uploads');
const RESUMES_DIR = path.join(UPLOADS_ROOT, 'resumes');
const OFFERS_DIR = path.join(UPLOADS_ROOT, 'offers');
const MAX_RESUME_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_OFFER_BYTES = 5 * 1024 * 1024; // 5 MB

fs.mkdirSync(RESUMES_DIR, { recursive: true });
fs.mkdirSync(OFFERS_DIR, { recursive: true });

const resumeStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(RESUMES_DIR, { recursive: true });
    cb(null, RESUMES_DIR);
  },
  filename: (_req, _file, cb) => {
    cb(null, `${crypto.randomUUID()}.pdf`);
  },
});

const offerStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(OFFERS_DIR, { recursive: true });
    cb(null, OFFERS_DIR);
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
  resumeUpload,
  offerUpload,
};
