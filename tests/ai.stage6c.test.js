'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const db = require('../src/config/db');
const { sessionStore } = require('../src/config/session');
const { RESUMES_DIR, MAX_RESUME_BYTES } = require('../src/config/upload');
const app = require('../src/app');
const aiRoutes = require('../src/routes/ai.routes');
const {
  MAX_PDF_PAGES,
  isPathStrictlyInsideDir,
  resolveStrictResumePath,
  extractTextFromPdfBuffer,
  extractResumePdfText,
} = require('../src/services/pdfResumeParser.service');
const {
  analyzeResumeText,
  generateInterviewPrep,
} = require('../src/services/resumeInterviewIntelligence.service');
const { notFoundHandler, errorHandler } = require('../src/middleware/error.middleware');

function escapePdfText(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Generates a real, standards-compliant PDF 1.4 buffer with 1 or more pages of
 * selectable text. Optionally pads with a valid PDF comment header to hit an
 * exact byte size (e.g., exact 2 MB boundary testing).
 */
function createMultiPagePdfBuffer(pagesLines = [['Sample']], { exactSizeBytes = null, encrypted = false } = {}) {
  const pageCount = Math.max(1, pagesLines.length);
  const fontObjNum = 3;
  const pageObjNums = [];
  const objects = [];

  // Placeholder for Catalog (1), Pages (2), Font (3)
  const contentObjStart = 4 + pageCount;
  for (let i = 0; i < pageCount; i += 1) {
    pageObjNums.push(4 + i);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>\nendobj\n`
  );
  objects.push(
    `${fontObjNum} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`
  );

  for (let i = 0; i < pageCount; i += 1) {
    const pageObjNum = 4 + i;
    const contentObjNum = contentObjStart + i;
    objects.push(
      `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjNum} 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj\n`
    );
  }

  for (let i = 0; i < pageCount; i += 1) {
    const contentObjNum = contentObjStart + i;
    const lines = pagesLines[i] || [];
    const textOps = lines.length
      ? [
          'BT',
          '/F1 11 Tf',
          '50 750 Td',
          '14 TL',
          ...lines.map((line, idx) =>
            idx === 0 ? `(${escapePdfText(line)}) Tj` : `T* (${escapePdfText(line)}) Tj`
          ),
          'ET',
        ].join('\n')
      : '';
    const streamLen = Buffer.byteLength(textOps, 'utf8');
    objects.push(
      `${contentObjNum} 0 obj\n<< /Length ${streamLen} >>\nstream\n${textOps}\nendstream\nendobj\n`
    );
  }

  let encryptObjNum = null;
  if (encrypted) {
    encryptObjNum = objects.length + 1;
    const dummy32 = '0'.repeat(64);
    objects.push(
      `${encryptObjNum} 0 obj\n<< /Filter /Standard /V 1 /R 2 /Length 40 /P -44 /O <${dummy32}> /U <${dummy32}> >>\nendobj\n`
    );
  }

  const assemble = (commentPadLen) => {
    const header =
      commentPadLen > 0
        ? `%PDF-1.4\n%${'A'.repeat(Math.max(0, commentPadLen - 2))}\n`
        : '%PDF-1.4\n';
    const parts = [header];
    const offsets = [0];
    let currentOffset = Buffer.byteLength(header, 'utf8');

    for (const obj of objects) {
      offsets.push(currentOffset);
      parts.push(obj);
      currentOffset += Buffer.byteLength(obj, 'utf8');
    }

    const xrefStart = currentOffset;
    const xrefLines = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
    for (let i = 1; i <= objects.length; i += 1) {
      xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    }

    const encryptEntry = encryptObjNum ? ` /Encrypt ${encryptObjNum} 0 R /ID [<0123456789ABCDEF> <0123456789ABCDEF>]` : '';
    const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encryptEntry} >>\nstartxref\n${xrefStart}\n%%EOF\n`;
    parts.push(xrefLines.join(''), trailer);
    return Buffer.from(parts.join(''), 'utf8');
  };

  if (!exactSizeBytes) {
    return assemble(0);
  }

  // Iteratively converge exact byte size (accounting for xrefStart digit width)
  let pad = 0;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const buf = assemble(pad);
    const diff = exactSizeBytes - buf.byteLength;
    if (diff === 0) return buf;
    pad += diff;
    if (pad < 0) {
      throw new Error(`exactSizeBytes (${exactSizeBytes}) is smaller than base PDF (${buf.byteLength})`);
    }
  }
  const finalBuf = assemble(pad);
  assert.equal(finalBuf.byteLength, exactSizeBytes);
  return finalBuf;
}

function createMinimalPdfBuffer(lines = []) {
  return createMultiPagePdfBuffer([lines]);
}

const TEST_USERS = {
  1: { user_id: 1, email: 'admin@placely.edu', role: 'admin', is_active: 1 },
  2: { user_id: 2, email: 'student.a@placely.edu', role: 'student', is_active: 1 },
  3: { user_id: 3, email: 'recruiter@company.com', role: 'recruiter', is_active: 1 },
  4: { user_id: 4, email: 'disabled.student@placely.edu', role: 'student', is_active: 0 },
  5: { user_id: 5, email: 'unlinked.student@placely.edu', role: 'student', is_active: 1 },
  6: { user_id: 6, email: 'student.b@placely.edu', role: 'student', is_active: 1 },
  7: { user_id: 7, email: 'student.rl.resume@placely.edu', role: 'student', is_active: 1 },
  8: { user_id: 8, email: 'student.rl.prep@placely.edu', role: 'student', is_active: 1 },
  9: { user_id: 9, email: 'student.c@placely.edu', role: 'student', is_active: 1 },
  10: { user_id: 10, email: 'student.d@placely.edu', role: 'student', is_active: 1 },
};

const STUDENT_PROFILES_BY_USER = {
  2: {
    student_id: 10,
    user_id: 2,
    roll_number: 'CS2027001',
    first_name: 'Aarav',
    last_name: 'Sharma',
    email: 'student.a@placely.edu',
    cgpa: 8.5,
    graduation_year: 2027,
    active_backlogs: 0,
    department_id: 1,
  },
  6: {
    student_id: 11,
    user_id: 6,
    roll_number: 'CS2027002',
    first_name: 'Diya',
    last_name: 'Nair',
    email: 'student.b@placely.edu',
    cgpa: 8.8,
    graduation_year: 2027,
    active_backlogs: 0,
    department_id: 1,
  },
  7: {
    student_id: 12,
    user_id: 7,
    roll_number: 'CS2027003',
    first_name: 'Rohan',
    last_name: 'Verma',
    email: 'student.rl.resume@placely.edu',
    cgpa: 8.1,
    graduation_year: 2027,
    active_backlogs: 0,
    department_id: 1,
  },
  8: {
    student_id: 13,
    user_id: 8,
    roll_number: 'CS2027004',
    first_name: 'Meera',
    last_name: 'Iyer',
    email: 'student.rl.prep@placely.edu',
    cgpa: 8.4,
    graduation_year: 2027,
    active_backlogs: 0,
    department_id: 1,
  },
  9: {
    student_id: 14,
    user_id: 9,
    roll_number: 'EC2027005',
    first_name: 'Karan',
    last_name: 'Patel',
    email: 'student.c@placely.edu',
    cgpa: 6.2, // Intentionally below 7.5 min CGPA for eligibility contrast test
    graduation_year: 2027,
    active_backlogs: 1,
    department_id: 2,
  },
  10: {
    student_id: 15,
    user_id: 10,
    roll_number: 'CS2027006',
    first_name: 'Ananya',
    last_name: 'Rao',
    email: 'student.d@placely.edu',
    cgpa: 8.6,
    graduation_year: 2027,
    active_backlogs: 0,
    department_id: 1,
  },
};

const CATALOG_SKILLS = [
  { skill_id: 1, skill_name: 'Node.js', category: 'Backend' },
  { skill_id: 2, skill_name: 'SQL', category: 'Database' },
  { skill_id: 3, skill_name: 'React', category: 'Frontend' },
  { skill_id: 4, skill_name: 'Docker', category: 'DevOps' },
  { skill_id: 5, skill_name: 'Python', category: 'Language' },
  { skill_id: 6, skill_name: 'C++', category: 'Language' },
  { skill_id: 7, skill_name: 'Go', category: 'Language' },
];

const UNIQUE_PII_SENTINEL = 'aarav.private.sentinel@example.test';
const UNIQUE_RESUME_PHRASE = 'SECRET_UNIQUE_RESUME_LINE_987654';

describe('Stage 6C & 6C.1 — PDF Resume Analysis & Interview Preparation (Mocked DB)', () => {
  let realAppServer;
  let realBaseUrl;
  let authTestServer;
  let authBaseUrl;
  let origPoolQuery;

  let poolQueryHandler = null;
  let capturedQueries = [];

  const createdTempFiles = [];
  const createdTempDirs = [];

  function writeTempResumeFile(buffer, prefix = 'test6c') {
    fs.mkdirSync(RESUMES_DIR, { recursive: true });
    const filename = `${prefix}-${crypto.randomUUID()}.pdf`;
    const fullPath = path.join(RESUMES_DIR, filename);
    fs.writeFileSync(fullPath, buffer);
    createdTempFiles.push(fullPath);
    return filename;
  }

  let validResumeFilename;
  let exact2MbResumeFilename;
  let blankResumeFilename;
  let zeroByteResumeFilename;
  let badMagicResumeFilename;
  let corruptedResumeFilename;
  let encryptedResumeFilename;
  let oversizedResumeFilename;
  let multiPageResumeFilename;
  let dirAsPdfFilename;
  let symlinkAsPdfFilename;

  async function aiPost(routePath, { userId = 2, body = undefined, rawBody = undefined } = {}) {
    const headers = {};
    if (userId !== null && userId !== undefined) {
      headers['x-test-user-id'] = String(userId);
    }
    let payload;
    if (rawBody !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = rawBody;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    return fetch(`${authBaseUrl}/api/ai${routePath}`, {
      method: 'POST',
      headers,
      body: payload,
    });
  }

  before(async () => {
    const baseResumeLines = [
      `Aarav Sharma | ${UNIQUE_PII_SENTINEL} | github.com/aarav`,
      'EDUCATION',
      'B.Tech in Computer Science, CGPA 8.5, Graduation 2027',
      'TECHNICAL SKILLS',
      'Node.js, SQL, Python, Git, REST API, Unit Testing, Data Structures',
      'PROJECTS',
      'Placement Portal Backend — Designed and implemented REST APIs serving 500 users.',
      `Optimized SQL queries and reduced response latency by 35%. ${UNIQUE_RESUME_PHRASE}`,
      'EXPERIENCE',
      'Software Engineering Intern — Built automated tests and backend services.',
    ];

    validResumeFilename = writeTempResumeFile(
      createMinimalPdfBuffer(baseResumeLines),
      'test6c-valid'
    );

    // Exact 2 MB valid PDF (2,097,152 bytes)
    exact2MbResumeFilename = writeTempResumeFile(
      createMultiPagePdfBuffer([baseResumeLines], { exactSizeBytes: MAX_RESUME_BYTES }),
      'test6c-exact2mb'
    );

    blankResumeFilename = writeTempResumeFile(createMinimalPdfBuffer(['   ']), 'test6c-blank');
    zeroByteResumeFilename = writeTempResumeFile(Buffer.alloc(0), 'test6c-zerobyte');

    badMagicResumeFilename = writeTempResumeFile(
      Buffer.from('NOT_A_PDF_HEADER_PNG_OR_TEXT_FILE_CONTENT', 'utf8'),
      'test6c-badmagic'
    );

    corruptedResumeFilename = writeTempResumeFile(
      Buffer.from('%PDF-1.4\n%%CORRUPTED_BINARY_STREAM_GARBAGE_INVALID_XREF\n', 'utf8'),
      'test6c-corrupt'
    );

    encryptedResumeFilename = writeTempResumeFile(
      createMultiPagePdfBuffer([['Encrypted Resume Content Node.js SQL']], { encrypted: true }),
      'test6c-encrypted'
    );

    const oversizedBuf = Buffer.alloc(MAX_RESUME_BYTES + 1, 0x20);
    Buffer.from('%PDF-1.4\n', 'ascii').copy(oversizedBuf, 0);
    oversizedResumeFilename = writeTempResumeFile(oversizedBuf, 'test6c-oversized');

    // 18-page PDF (> MAX_PDF_PAGES = 15); pages 16-18 contain a sentinel skill (C++) that must be truncated
    const eighteenPages = [];
    for (let p = 1; p <= 18; p += 1) {
      if (p === 1) {
        eighteenPages.push(baseResumeLines);
      } else if (p <= 15) {
        eighteenPages.push([`Page ${p} coursework summary with Node.js and SQL.`]);
      } else {
        eighteenPages.push([`Page ${p} overflow content C++ OVERFLOW_PAGE_SENTINEL_${p}`]);
      }
    }
    multiPageResumeFilename = writeTempResumeFile(
      createMultiPagePdfBuffer(eighteenPages),
      'test6c-multipage'
    );

    // Non-regular file (directory named *.pdf) inside RESUMES_DIR
    dirAsPdfFilename = `test6c-dir-${crypto.randomUUID()}.pdf`;
    const dirAsPdfPath = path.join(RESUMES_DIR, dirAsPdfFilename);
    fs.mkdirSync(dirAsPdfPath, { recursive: true });
    createdTempDirs.push(dirAsPdfPath);

    // Optional real OS symlink/junction when environment permits creating symlinks
    symlinkAsPdfFilename = null;
    try {
      const candidateLinkName = `test6c-symlink-${crypto.randomUUID()}.pdf`;
      const symlinkPath = path.join(RESUMES_DIR, candidateLinkName);
      fs.symlinkSync(
        path.resolve(RESUMES_DIR, '..'),
        symlinkPath,
        process.platform === 'win32' ? 'junction' : 'dir'
      );
      createdTempFiles.push(symlinkPath);
      symlinkAsPdfFilename = candidateLinkName;
    } catch {
      symlinkAsPdfFilename = null;
    }

    origPoolQuery = db.pool.query.bind(db.pool);
    db.pool.query = async (sql, params = []) => {
      const sqlStr = String(sql);
      capturedQueries.push({ sql: sqlStr, params });

      if (sqlStr.includes('FROM users WHERE user_id = ?')) {
        const u = TEST_USERS[Number(params[0])];
        return [u ? [u] : []];
      }

      if (sqlStr.includes('FROM students') && sqlStr.includes('WHERE user_id = ?')) {
        const prof = STUDENT_PROFILES_BY_USER[Number(params[0])];
        return [prof ? [prof] : []];
      }

      if (typeof poolQueryHandler === 'function') {
        const handled = await poolQueryHandler(sqlStr, params);
        if (handled !== undefined) return handled;
      }

      return [[]];
    };

    realAppServer = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    realBaseUrl = `http://127.0.0.1:${realAppServer.address().port}`;

    const authApp = express();
    authApp.use(express.json());
    authApp.use((req, _res, next) => {
      const rawId = req.headers['x-test-user-id'];
      req.session = {
        user: rawId ? { userId: Number(rawId) } : undefined,
        destroy: (cb) => cb && cb(),
      };
      next();
    });
    authApp.use('/api/ai', aiRoutes);
    authApp.use(notFoundHandler);
    authApp.use(errorHandler);

    authTestServer = await new Promise((resolve) => {
      const s = authApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    authBaseUrl = `http://127.0.0.1:${authTestServer.address().port}`;
  });

  beforeEach(() => {
    poolQueryHandler = null;
    capturedQueries = [];
  });

  after(async () => {
    db.pool.query = origPoolQuery;
    for (const filePath of createdTempFiles) {
      try {
        fs.unlinkSync(filePath);
      } catch {}
    }
    for (const dirPath of createdTempDirs) {
      try {
        fs.rmSync(dirPath, { recursive: true, force: true });
      } catch {}
    }
    if (realAppServer) await new Promise((r) => realAppServer.close(r));
    if (authTestServer) await new Promise((r) => authTestServer.close(r));
    try {
      if (typeof sessionStore.close === 'function') await sessionStore.close();
    } catch {}
    try {
      await db.pool.end();
    } catch {}
  });

  describe('1. Security, RBAC, Path Containment & Direct PDF Parser Safeguards', () => {
    it('rejects unauthenticated requests with 401 on both Stage 6C routes on real app', async () => {
      const r1 = await fetch(`${realBaseUrl}/api/ai/resume-analysis/101`, { method: 'POST' });
      assert.equal(r1.status, 401);

      const r2 = await fetch(`${realBaseUrl}/api/ai/interview-prep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'Backend Developer' }),
      });
      assert.equal(r2.status, 401);
    });

    it('enforces student-only RBAC and rejects recruiter, admin, deactivated, unlinked, and unknown users', async () => {
      for (const route of ['/resume-analysis/101', '/interview-prep']) {
        const body = route === '/interview-prep' ? { role: 'Backend Developer' } : {};
        assert.equal((await aiPost(route, { userId: 3, body })).status, 403, `recruiter on ${route}`);
        assert.equal((await aiPost(route, { userId: 1, body })).status, 403, `admin on ${route}`);
        assert.equal((await aiPost(route, { userId: 4, body })).status, 403, `disabled student on ${route}`);
        assert.equal((await aiPost(route, { userId: 5, body })).status, 404, `unlinked student on ${route}`);
        assert.equal((await aiPost(route, { userId: 999, body })).status, 401, `unknown user on ${route}`);
      }
    });

    it('isPathStrictlyInsideDir and resolveStrictResumePath prevent traversal, escape, separators, null bytes, and non-PDFs', () => {
      assert.equal(isPathStrictlyInsideDir(RESUMES_DIR, RESUMES_DIR), false);
      assert.equal(isPathStrictlyInsideDir(RESUMES_DIR, path.resolve(RESUMES_DIR, '..')), false);
      assert.equal(
        isPathStrictlyInsideDir(RESUMES_DIR, path.join(RESUMES_DIR, 'valid.pdf')),
        true
      );

      assert.equal(resolveStrictResumePath('../../.env'), null);
      assert.equal(resolveStrictResumePath('..\\..\\secret.pdf'), null);
      assert.equal(resolveStrictResumePath('nested/resume.pdf'), null);
      assert.equal(resolveStrictResumePath('nested\\resume.pdf'), null);
      assert.equal(resolveStrictResumePath('resume.pdf\0.txt'), null);
      assert.equal(resolveStrictResumePath('resume.txt'), null);
      assert.equal(resolveStrictResumePath('C:resume.pdf'), null);
      assert.equal(resolveStrictResumePath(''), null);

      const safe = resolveStrictResumePath('valid-uuid-file.pdf');
      assert.ok(safe && isPathStrictlyInsideDir(RESUMES_DIR, safe));
    });

    it('bounded reader accepts exact 2 MB PDF and rejects 2 MB + 1, zero-byte, missing, symlink, directory, encrypted, and bad-magic files', async () => {
      // 1. Exact 2 MB valid PDF accepted
      const exactResult = await extractResumePdfText(exact2MbResumeFilename);
      assert.equal(exactResult.pageCount, 1);
      assert.ok(exactResult.text.includes('Node.js'));

      // 2. Above 2 MB (2 MB + 1) rejected
      await assert.rejects(
        () => extractResumePdfText(oversizedResumeFilename),
        (err) => err.statusCode === 400 && /2 MB/i.test(err.message)
      );

      // 3. Invalid PDF magic bytes from opened handle buffer rejected
      await assert.rejects(
        () => extractResumePdfText(badMagicResumeFilename),
        (err) => err.statusCode === 400 && /valid PDF/i.test(err.message)
      );

      // 4. Missing file -> 404
      await assert.rejects(
        () => extractResumePdfText('non-existent-stage6c-file.pdf'),
        (err) => err.statusCode === 404
      );

      // 5. Zero-byte file -> 400
      await assert.rejects(
        () => extractResumePdfText(zeroByteResumeFilename),
        (err) => err.statusCode === 400 && /empty/i.test(err.message)
      );

      // 6. Non-regular file (directory) & symlink / realpath-escape -> 400
      await assert.rejects(
        () => extractResumePdfText(dirAsPdfFilename),
        (err) => err.statusCode === 400 && /invalid/i.test(err.message)
      );

      if (symlinkAsPdfFilename) {
        await assert.rejects(
          () => extractResumePdfText(symlinkAsPdfFilename),
          (err) => err.statusCode === 400 && /invalid/i.test(err.message)
        );
      }

      // Deterministic symlink & realpath-escape verification (works even in non-elevated sandboxes)
      const origLstat = fs.promises.lstat;
      const origRealpath = fs.promises.realpath;
      try {
        fs.promises.lstat = async () => ({
          isSymbolicLink: () => true,
          isFile: () => false,
          size: 1024,
        });
        await assert.rejects(
          () => extractResumePdfText(validResumeFilename),
          (err) => err.statusCode === 400 && /invalid/i.test(err.message)
        );

        fs.promises.lstat = origLstat;
        fs.promises.realpath = async (target) => {
          if (String(target).endsWith(validResumeFilename)) {
            return path.resolve(os.tmpdir(), 'escaped-outside-resumes.pdf');
          }
          return origRealpath(target);
        };
        await assert.rejects(
          () => extractResumePdfText(validResumeFilename),
          (err) => err.statusCode === 400 && /invalid/i.test(err.message)
        );
      } finally {
        fs.promises.lstat = origLstat;
        fs.promises.realpath = origRealpath;
      }

      // 7. Encrypted / password-protected PDF -> 422
      await assert.rejects(
        () => extractResumePdfText(encryptedResumeFilename),
        (err) => err.statusCode === 422 && /password-protected/i.test(err.message)
      );
    });

    it('enforces MAX_PDF_PAGES (15) truncation and configured MAX_EXTRACTED_CHARS truncation', async () => {
      // 8. 18-page PDF truncated cleanly at MAX_PDF_PAGES (15)
      const multiRes = await extractResumePdfText(multiPageResumeFilename);
      assert.equal(multiRes.pageCount, 18);
      assert.equal(multiRes.pagesParsed, MAX_PDF_PAGES);
      assert.equal(multiRes.truncatedByPageLimit, true);
      assert.equal(multiRes.text.includes('OVERFLOW_PAGE_SENTINEL_16'), false);
      assert.equal(multiRes.text.includes('OVERFLOW_PAGE_SENTINEL_18'), false);

      // 9. Character limit truncation
      const validBuf = fs.readFileSync(path.join(RESUMES_DIR, validResumeFilename));
      const charLimited = await extractTextFromPdfBuffer(validBuf, { maxChars: 120 });
      assert.equal(charLimited.truncatedByCharLimit, true);
      assert.ok(charLimited.charCount <= 120);
    });

    it('cancels async parsing on timeout, stops additional pages, calls destroy(), and emits ZERO unhandled rejections', async () => {
      // 10 & 11. Timeout + cleanup + zero unhandled rejections
      const unhandled = [];
      const onUnhandled = (reason) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);

      let pagesRequested = 0;
      let destroyCalled = false;
      const validBuf = fs.readFileSync(path.join(RESUMES_DIR, validResumeFilename));

      const slowMockPdfJsLoader = async () => ({
        VerbosityLevel: { ERRORS: 0 },
        getDocument: () => {
          const doc = {
            numPages: 10,
            async getPage(pageNum) {
              pagesRequested += 1;
              await new Promise((r) => setTimeout(r, 25));
              if (destroyCalled) {
                throw new Error('Destroyed during slow page read');
              }
              return {
                async getTextContent() {
                  return { items: [{ str: `Slow page ${pageNum}`, hasEOL: true }] };
                },
              };
            },
            async destroy() {
              destroyCalled = true;
              throw new Error('Simulated destroy rejection');
            },
          };
          return {
            promise: Promise.resolve(doc),
            async destroy() {
              destroyCalled = true;
              throw new Error('Simulated task destroy rejection');
            },
          };
        },
      });

      try {
        await assert.rejects(
          () =>
            extractTextFromPdfBuffer(validBuf, {
              timeoutMs: 40,
              pdfjsLoader: slowMockPdfJsLoader,
            }),
          (err) => err.statusCode === 422 && /timed out/i.test(err.message)
        );

        // Wait briefly to confirm no late unhandled rejections fire after timeout
        await new Promise((r) => setTimeout(r, 80));

        assert.equal(destroyCalled, true, 'Expected destroy() cleanup on timeout');
        assert.ok(
          pagesRequested < 10,
          `Expected timeout to stop page extraction early (requested ${pagesRequested}/10)`
        );
        assert.equal(
          unhandled.length,
          0,
          `Unexpected unhandled rejections during timeout cleanup: ${unhandled.length}`
        );
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    });
  });

  describe('2. POST /api/ai/resume-analysis/:resumeId', () => {
    const ownedResumes = () => ({
      101: {
        resume_id: 101,
        student_id: 10,
        original_filename: 'Aarav_Resume_2027.pdf',
        stored_filename: validResumeFilename,
        mime_type: 'application/pdf',
        file_size_bytes: 2048,
        is_primary: 1,
      },
      102: {
        resume_id: 102,
        student_id: 11, // Belongs to Student B, NOT Student A (student_id 10)
        original_filename: 'Diya_Resume.pdf',
        stored_filename: validResumeFilename,
        mime_type: 'application/pdf',
        file_size_bytes: 2048,
        is_primary: 1,
      },
      103: {
        resume_id: 103,
        student_id: 15,
        original_filename: 'bad_magic.pdf',
        stored_filename: badMagicResumeFilename,
        mime_type: 'application/pdf',
        file_size_bytes: 512,
        is_primary: 0,
      },
      104: {
        resume_id: 104,
        student_id: 15,
        original_filename: 'corrupt.pdf',
        stored_filename: corruptedResumeFilename,
        mime_type: 'application/pdf',
        file_size_bytes: 512,
        is_primary: 0,
      },
      105: {
        resume_id: 105,
        student_id: 15,
        original_filename: 'oversized.pdf',
        stored_filename: oversizedResumeFilename,
        mime_type: 'application/pdf',
        file_size_bytes: 1024, // Stale DB metadata; actual file on disk is > 2 MB
        is_primary: 0,
      },
      106: {
        resume_id: 106,
        student_id: 15,
        original_filename: 'traversal.pdf',
        stored_filename: '../../.env',
        mime_type: 'application/pdf',
        file_size_bytes: 512,
        is_primary: 0,
      },
      107: {
        resume_id: 107,
        student_id: 15,
        original_filename: 'blank_scan.pdf',
        stored_filename: blankResumeFilename,
        mime_type: 'application/pdf',
        file_size_bytes: 1024,
        is_primary: 0,
      },
      108: {
        resume_id: 108,
        student_id: 10,
        original_filename: 'wrong_mime.pdf',
        stored_filename: validResumeFilename,
        mime_type: 'text/plain', // L3: Invalid stored MIME metadata
        file_size_bytes: 2048,
        is_primary: 0,
      },
      109: {
        resume_id: 109,
        student_id: 15,
        original_filename: 'multipage_18.pdf',
        stored_filename: multiPageResumeFilename,
        mime_type: 'application/pdf',
        file_size_bytes: 12000,
        is_primary: 0,
      },
      110: {
        resume_id: 110,
        student_id: 15,
        original_filename: 'encrypted.pdf',
        stored_filename: encryptedResumeFilename,
        mime_type: 'application/pdf',
        file_size_bytes: 1024,
        is_primary: 0,
      },
      111: {
        resume_id: 111,
        student_id: 11,
        original_filename: 'AuditFail_Resume.pdf',
        stored_filename: validResumeFilename,
        mime_type: 'application/pdf',
        file_size_bytes: 2048,
        is_primary: 1,
      },
    });

    function installResumeDbMock({ failAuditMode = null } = {}) {
      const resumes = ownedResumes();
      poolQueryHandler = async (sql, params) => {
        if (sql.includes('FROM student_resumes')) {
          const [resumeId, studentId] = params;
          const row = resumes[Number(resumeId)];
          if (row && Number(row.student_id) === Number(studentId)) {
            return [[row]];
          }
          return [[]];
        }
        if (sql.includes('FROM skills') && !sql.includes('student_skills')) {
          return [CATALOG_SKILLS];
        }
        if (sql.includes('FROM student_skills')) {
          return [[
            { skill_id: 1, skill_name: 'Node.js', category: 'Backend', proficiency: 'Advanced' },
            { skill_id: 3, skill_name: 'React', category: 'Frontend', proficiency: 'Intermediate' },
          ]];
        }
        if (sql.includes('FROM placement_drives pd')) {
          const allDrives = [
            {
              drive_id: 50,
              company_id: 1,
              company_name: 'Acme Verified',
              company_verification_status: 'Verified',
              job_title: 'Backend Engineer',
              approval_status: 'Approved',
              status: 'Open',
              application_deadline: '2099-12-31',
            },
          ];
          if (sql.includes('pd.drive_id = ?')) {
            const target = Number(params[0]);
            return [allDrives.filter((d) => d.drive_id === target)];
          }
          return [allDrives];
        }
        if (sql.includes('FROM drive_eligible_departments')) {
          return [[{ drive_id: 50, department_id: 1 }]];
        }
        if (sql.includes('FROM drive_required_skills')) {
          return [[
            { drive_id: 50, skill_id: 1, skill_name: 'Node.js', category: 'Backend', is_mandatory: 1 },
            { drive_id: 50, skill_id: 4, skill_name: 'Docker', category: 'DevOps', is_mandatory: 1 },
          ]];
        }
        if (sql.includes('INSERT INTO audit_logs')) {
          if (failAuditMode === 'with_code') {
            const dbErr = new Error('RAW_INTERNAL_SQL_MESSAGE_MUST_NOT_BE_LOGGED');
            dbErr.code = 'ER_LOCK_WAIT_TIMEOUT';
            throw dbErr;
          }
          if (failAuditMode === 'without_code') {
            throw new Error('RAW_SENSITIVE_MESSAGE_WITHOUT_CODE');
          }
          return [{ insertId: 9001 }];
        }
        return [[]];
      };
    }

    it('analyzes a valid owned PDF, returns deterministic metadata, leaks zero raw text/paths, and logs minimal AI_RESUME_ANALYZED audit event', async () => {
      installResumeDbMock();

      const res = await aiPost('/resume-analysis/101', { userId: 2, body: { drive_id: 50 } });
      assert.equal(res.status, 200);
      const raw = await res.text();
      const body = JSON.parse(raw);

      assert.equal(body.success, true);
      assert.equal(body.data.meta.mode, 'deterministic');
      assert.equal(body.data.meta.generated_insight, true);
      assert.equal(body.data.meta.authoritative_db_record, false);
      assert.equal(body.data.target_drive.drive_id, 50);

      const detectedNames = body.data.detected_skills.map((s) => s.skill_name);
      assert.ok(detectedNames.includes('Node.js'));
      assert.ok(detectedNames.includes('SQL'));
      assert.ok(detectedNames.includes('Python'));
      assert.equal(detectedNames.includes('Go'), false);

      assert.ok(body.data.missing_skills.some((s) => s.skill_name === 'Docker'));
      assert.ok(body.data.profile_skills_not_in_resume.some((s) => s.skill_name === 'React'));
      assert.ok(body.data.resume_skills_not_in_profile.some((s) => s.skill_name === 'Python'));

      assert.equal(raw.includes(UNIQUE_RESUME_PHRASE), false);
      assert.equal(raw.includes(UNIQUE_PII_SENTINEL), false);
      assert.equal(raw.includes(validResumeFilename), false);
      assert.equal(raw.includes('uploads'), false);

      const auditCall = capturedQueries.find((q) => q.sql.includes('INSERT INTO audit_logs'));
      assert.ok(auditCall);
      assert.equal(auditCall.params[1], 'AI_RESUME_ANALYZED');
      const details = JSON.parse(auditCall.params[4]);
      assert.equal(details.resume_id, 101);
      assert.equal(details.target_drive_id, 50);
      assert.equal(details.mode, 'deterministic');
      assert.equal(auditCall.params[4].includes(UNIQUE_RESUME_PHRASE), false);
      assert.equal(auditCall.params[4].includes(UNIQUE_PII_SENTINEL), false);
    });

    it('returns identical 404 for another student’s resume (IDOR) and unknown resume ID, and rejects non-PDF MIME metadata (400)', async () => {
      installResumeDbMock();

      const otherRes = await aiPost('/resume-analysis/102', { userId: 2, body: {} });
      assert.equal(otherRes.status, 404);
      const otherBody = await otherRes.json();

      const unknownRes = await aiPost('/resume-analysis/99999', { userId: 2, body: {} });
      assert.equal(unknownRes.status, 404);
      const unknownBody = await unknownRes.json();
      assert.equal(otherBody.error.message, unknownBody.error.message);

      // 12. Non-PDF stored MIME metadata rejected before parsing
      const badMimeRes = await aiPost('/resume-analysis/108', { userId: 2, body: {} });
      assert.equal(badMimeRes.status, 400);
      const badMimeBody = await badMimeRes.json();
      assert.match(badMimeBody.error.message, /MIME|valid PDF/i);

      // Invalid body / params -> 400
      assert.equal((await aiPost('/resume-analysis/not-a-number', { userId: 2, body: {} })).status, 400);
      assert.equal((await aiPost('/resume-analysis/101', { userId: 2, rawBody: '[]' })).status, 400);
      assert.equal((await aiPost('/resume-analysis/101', { userId: 2, body: { drive_id: -3 } })).status, 400);
    });

    it('rejects bad magic (400), corrupted (422), encrypted (422), >2 MB (400), traversal (400), blank (422), and truncates >15-page PDF cleanly', async () => {
      installResumeDbMock();

      assert.equal((await aiPost('/resume-analysis/103', { userId: 9, body: {} })).status, 404); // Not owned by student 14
      assert.equal((await aiPost('/resume-analysis/103', { userId: 10, body: {} })).status, 400);
      assert.equal((await aiPost('/resume-analysis/104', { userId: 10, body: {} })).status, 422);
      assert.equal((await aiPost('/resume-analysis/110', { userId: 10, body: {} })).status, 422);
      assert.equal((await aiPost('/resume-analysis/105', { userId: 10, body: {} })).status, 400);

      const travRes = await aiPost('/resume-analysis/106', { userId: 10, body: {} });
      assert.equal(travRes.status, 400);
      const travText = await travRes.text();
      assert.equal(travText.includes('.env'), false);

      assert.equal((await aiPost('/resume-analysis/107', { userId: 10, body: {} })).status, 422);

      // 18-page PDF succeeds with analysis_truncated: true and pages_parsed === 15
      const mpRes = await aiPost('/resume-analysis/109', { userId: 10, body: {} });
      assert.equal(mpRes.status, 200);
      const mpBody = await mpRes.json();
      assert.equal(mpBody.data.resume.page_count, 18);
      assert.equal(mpBody.data.resume.pages_parsed, MAX_PDF_PAGES);
      assert.equal(mpBody.data.resume.analysis_truncated, true);
      // C++ only appeared on pages 16-18 so must not be detected
      assert.equal(mpBody.data.detected_skills.some((s) => s.skill_name === 'C++'), false);
    });

    it('gracefully handles audit_logs failures with safe stable codes only (never raw DB error messages)', async () => {
      const origConsoleError = console.error;
      const loggedErrors = [];
      console.error = (...args) => loggedErrors.push(args.join(' '));

      try {
        // Case A: DB error with standard code -> logs only stable code, not message
        installResumeDbMock({ failAuditMode: 'with_code' });
        const r1 = await aiPost('/resume-analysis/111', { userId: 6, body: {} });
        assert.equal(r1.status, 200);
        const t1 = await r1.text();
        assert.equal(t1.includes('ER_LOCK_WAIT_TIMEOUT'), false);
        assert.equal(t1.includes('RAW_INTERNAL_SQL_MESSAGE'), false);

        // Case B: Error without code -> logs generic AUDIT_WRITE_FAILED, never raw error message
        installResumeDbMock({ failAuditMode: 'without_code' });
        const r2 = await aiPost('/resume-analysis/111', { userId: 6, body: {} });
        assert.equal(r2.status, 200);

        assert.equal(loggedErrors.length, 2);
        assert.match(loggedErrors[0], /ER_LOCK_WAIT_TIMEOUT/);
        assert.equal(loggedErrors[0].includes('RAW_INTERNAL_SQL_MESSAGE'), false);
        assert.match(loggedErrors[1], /AUDIT_WRITE_FAILED/);
        assert.equal(loggedErrors[1].includes('RAW_SENSITIVE_MESSAGE_WITHOUT_CODE'), false);
      } finally {
        console.error = origConsoleError;
      }
    });

    it('enforces per-student rate limiting (429) on POST /api/ai/resume-analysis/:resumeId', async () => {
      poolQueryHandler = async (sql) => {
        if (sql.includes('FROM student_resumes')) {
          return [[{
            resume_id: 201,
            student_id: 12,
            original_filename: 'RL_Resume.pdf',
            stored_filename: validResumeFilename,
            mime_type: 'application/pdf',
            file_size_bytes: 2048,
            is_primary: 1,
          }]];
        }
        if (sql.includes('FROM skills') && !sql.includes('student_skills')) return [CATALOG_SKILLS];
        if (sql.includes('INSERT INTO audit_logs')) return [{ insertId: 9002 }];
        return [[]];
      };

      let limitedStatus = null;
      let rateLimitHeaderSeen = false;

      for (let i = 0; i < 12; i += 1) {
        const r = await aiPost('/resume-analysis/201', { userId: 7, body: {} });
        if (r.headers.get('ratelimit-limit')) rateLimitHeaderSeen = true;
        if (r.status === 429) {
          limitedStatus = r.status;
          const body = await r.json();
          assert.equal(body.success, false);
          assert.match(body.error.message, /too many/i);
          break;
        }
        assert.equal(r.status, 200);
      }

      assert.equal(rateLimitHeaderSeen, true);
      assert.equal(limitedStatus, 429);
    });
  });

  describe('3. POST /api/ai/interview-prep — Access Control, Eligibility & Source Attribution', () => {
    /**
     * Realistic DB fixture evaluator that actually checks the SQL WHERE clauses
     * for Verified company, Approved drive, Open/Closed status, student ownership,
     * and non-Withdrawn application filtering.
     */
    const DRIVE_FIXTURES = [
      {
        drive_id: 50,
        company_id: 1,
        company_name: 'Acme Verified',
        company_verification_status: 'Verified',
        job_title: 'Cloud Data Engineer',
        eligibility_cgpa: 7.5,
        max_backlogs: 0,
        min_graduation_year: 2026,
        max_graduation_year: 2028,
        approval_status: 'Approved',
        status: 'Open',
        application_deadline: '2099-12-31',
      },
      {
        drive_id: 51,
        company_id: 1,
        company_name: 'Acme Verified',
        company_verification_status: 'Verified',
        job_title: 'Expired Active-App Engineer',
        eligibility_cgpa: 7.0,
        max_backlogs: 0,
        approval_status: 'Approved',
        status: 'Open',
        application_deadline: '2020-01-01',
      },
      {
        drive_id: 52,
        company_id: 1,
        company_name: 'Acme Verified',
        company_verification_status: 'Verified',
        job_title: 'Closed Interview Drive',
        eligibility_cgpa: 7.0,
        max_backlogs: 0,
        approval_status: 'Approved',
        status: 'Closed',
        application_deadline: '2025-01-01',
      },
      {
        drive_id: 53,
        company_id: 2,
        company_name: 'Pending Unverified Corp',
        company_verification_status: 'Pending',
        job_title: 'Unverified Drive',
        approval_status: 'Approved',
        status: 'Open',
        application_deadline: '2099-12-31',
      },
      {
        drive_id: 54,
        company_id: 1,
        company_name: 'Acme Verified',
        company_verification_status: 'Verified',
        job_title: 'Unapproved Pending Drive',
        approval_status: 'Pending',
        status: 'Open',
        application_deadline: '2099-12-31',
      },
    ];

    const APPLICATION_FIXTURES = [
      // Student 11 (userId 6) has active applications on Closed drive 52 & Expired drive 51
      { application_id: 301, student_id: 11, drive_id: 52, status: 'Interview Scheduled' },
      { application_id: 302, student_id: 11, drive_id: 51, status: 'Shortlisted' },
      // Student 10 (userId 2) ONLY has a Withdrawn application on Closed drive 52
      { application_id: 303, student_id: 10, drive_id: 52, status: 'Withdrawn' },
      // Even if an application row existed on unverified drive 53 or unapproved drive 54, SQL must block them
      { application_id: 304, student_id: 11, drive_id: 53, status: 'Applied' },
      { application_id: 305, student_id: 11, drive_id: 54, status: 'Applied' },
    ];

    function installInterviewPrepDbMock({
      studentSkillsByStudent = {},
      studentProjectsByStudent = {},
      driveSkillsByDrive = {},
      driveDeptsByDrive = {},
    } = {}) {
      poolQueryHandler = async (sql, params) => {
        if (sql.includes('FROM placement_drives pd')) {
          const driveId = Number(params[0]);
          const requireVerified = sql.includes("c.verification_status = 'Verified'");
          const requireApproved = sql.includes("pd.approval_status = 'Approved'");
          const allowOpenOrClosed = sql.includes("pd.status IN ('Open', 'Closed')");

          const matches = DRIVE_FIXTURES.filter((d) => {
            if (d.drive_id !== driveId) return false;
            if (requireVerified && d.company_verification_status !== 'Verified') return false;
            if (requireApproved && d.approval_status !== 'Approved') return false;
            if (allowOpenOrClosed && !['Open', 'Closed'].includes(d.status)) return false;
            return true;
          });
          return [matches];
        }

        if (sql.includes('FROM applications')) {
          const [studentId, driveId] = params.map(Number);
          const excludeWithdrawn = sql.includes("status != 'Withdrawn'");
          const matches = APPLICATION_FIXTURES.filter((a) => {
            if (a.student_id !== studentId || a.drive_id !== driveId) return false;
            if (excludeWithdrawn && a.status === 'Withdrawn') return false;
            return true;
          });
          return [matches];
        }

        if (sql.includes('FROM drive_eligible_departments')) {
          const driveId = Number(params[0]);
          const depts = driveDeptsByDrive[driveId] || [];
          return [depts.map((department_id) => ({ drive_id: driveId, department_id }))];
        }

        if (sql.includes('FROM drive_required_skills')) {
          const driveId = Number(params[0]);
          return [driveSkillsByDrive[driveId] || []];
        }

        if (sql.includes('FROM student_skills')) {
          const studentId = Number(params[0]);
          return [studentSkillsByStudent[studentId] || []];
        }

        if (sql.includes('FROM student_projects')) {
          const studentId = Number(params[0]);
          return [studentProjectsByStudent[studentId] || []];
        }

        return [[]];
      };
    }

    it('rejects invalid payloads including duplicate categories (400)', async () => {
      assert.equal((await aiPost('/interview-prep', { userId: 2, rawBody: '[]' })).status, 400);
      assert.equal((await aiPost('/interview-prep', { userId: 2, body: { drive_id: -1 } })).status, 400);
      assert.equal((await aiPost('/interview-prep', { userId: 2, body: { role: 'A' } })).status, 400);
      assert.equal((await aiPost('/interview-prep', { userId: 2, body: { topic: 'Bad\x00Topic' } })).status, 400);
      assert.equal(
        (await aiPost('/interview-prep', { userId: 2, body: { categories: ['invalid_cat'] } })).status,
        400
      );
      // 22. Duplicate categories rejected with 400
      const dupRes = await aiPost('/interview-prep', {
        userId: 2,
        body: { categories: ['technical', 'technical'] },
      });
      assert.equal(dupRes.status, 400);
      assert.equal((await aiPost('/interview-prep', { userId: 2, body: { question_count: 2 } })).status, 400);
      assert.equal((await aiPost('/interview-prep', { userId: 2, body: { question_count: 50 } })).status, 400);
    });

    it('allows already-applied student on Closed & expired drives, blocks Withdrawn/other-student/unverified/unapproved, and separates current_eligibility', async () => {
      installInterviewPrepDbMock({
        studentSkillsByStudent: {
          11: [{ skill_id: 5, skill_name: 'Python', category: 'Language', proficiency: 'Advanced' }],
          14: [], // Ineligible student (CGPA 6.2, dept 2, backlogs 1)
        },
        studentProjectsByStudent: {
          11: [{ project_id: 77, title: 'Campus Bus Tracker', tech_stack: 'Node.js, MySQL' }],
        },
        driveDeptsByDrive: {
          50: [1],
          51: [1],
          52: [1],
        },
        driveSkillsByDrive: {
          50: [{ drive_id: 50, skill_id: 4, skill_name: 'Docker', category: 'DevOps', is_mandatory: 1 }],
          51: [{ drive_id: 51, skill_id: 2, skill_name: 'SQL', category: 'Database', is_mandatory: 1 }],
          52: [{ drive_id: 52, skill_id: 2, skill_name: 'SQL', category: 'Database', is_mandatory: 1 }],
        },
      });

      // 13. Already-applied student (userId 6 / student 11) prepares for Closed drive 52 -> 200
      const closedRes = await aiPost('/interview-prep', { userId: 6, body: { drive_id: 52, question_count: 8 } });
      assert.equal(closedRes.status, 200);
      const closedBody = await closedRes.json();
      assert.equal(closedBody.data.context_used.target_drive.drive_id, 52);
      assert.equal(closedBody.data.context_used.target_drive.drive_status, 'Closed');
      assert.equal(closedBody.data.context_used.target_drive.has_active_application, true);
      assert.equal(closedBody.data.context_used.target_drive.application_status, 'Interview Scheduled');
      assert.equal(closedBody.data.context_used.target_drive.access_reason, 'active_application');
      // 18. Current eligibility is honestly false because drive is Closed
      assert.equal(closedBody.data.context_used.target_drive.current_eligibility.eligible, false);
      assert.equal(closedBody.data.context_used.target_drive.current_eligibility.checks.drive_open, false);
      assert.ok(
        closedBody.data.questions.some(
          (q) => q.source_basis === 'student_project' && q.question.includes('Campus Bus Tracker')
        )
      );

      // Verify actual SQL conditions enforced Verified, Approved, Open/Closed, and status != 'Withdrawn'
      const driveSql = capturedQueries.find((q) => q.sql.includes('FROM placement_drives pd'));
      assert.ok(driveSql.sql.includes("c.verification_status = 'Verified'"));
      assert.ok(driveSql.sql.includes("pd.approval_status = 'Approved'"));
      assert.ok(driveSql.sql.includes("pd.status IN ('Open', 'Closed')"));
      const appSql = capturedQueries.find((q) => q.sql.includes('FROM applications'));
      assert.ok(appSql.sql.includes("status != 'Withdrawn'"));

      // 14. Already-applied student (userId 6) prepares for expired-deadline drive 51 -> 200
      const expOwnedRes = await aiPost('/interview-prep', { userId: 6, body: { drive_id: 51 } });
      assert.equal(expOwnedRes.status, 200);
      const expOwnedBody = await expOwnedRes.json();
      assert.equal(expOwnedBody.data.context_used.target_drive.has_active_application, true);
      assert.equal(expOwnedBody.data.context_used.target_drive.application_status, 'Shortlisted');
      assert.equal(expOwnedBody.data.context_used.target_drive.access_reason, 'active_application');
      assert.equal(expOwnedBody.data.context_used.target_drive.current_eligibility.eligible, false);
      assert.equal(expOwnedBody.data.context_used.target_drive.current_eligibility.checks.deadline, false);

      // 15. Withdrawn application (userId 2 / student 10 on drive 52) does NOT grant access -> 404
      assert.equal((await aiPost('/interview-prep', { userId: 2, body: { drive_id: 52 } })).status, 404);

      // 16. Another student's active application (userId 9 / student 14 on expired drive 51 or closed drive 52) -> 404
      assert.equal((await aiPost('/interview-prep', { userId: 9, body: { drive_id: 51 } })).status, 404);
      assert.equal((await aiPost('/interview-prep', { userId: 9, body: { drive_id: 52 } })).status, 404);

      // 17. Unverified company (drive 53) and unapproved drive (drive 54) remain 404 even with an application row
      assert.equal((await aiPost('/interview-prep', { userId: 6, body: { drive_id: 53 } })).status, 404);
      assert.equal((await aiPost('/interview-prep', { userId: 6, body: { drive_id: 54 } })).status, 404);

      // 18. Open active drive (drive 50) accessed by currently ineligible student (userId 9) -> 200 with honest eligibility=false
      const openIneligRes = await aiPost('/interview-prep', { userId: 9, body: { drive_id: 50 } });
      assert.equal(openIneligRes.status, 200);
      const openIneligBody = await openIneligRes.json();
      assert.equal(openIneligBody.data.context_used.target_drive.has_active_application, false);
      assert.equal(openIneligBody.data.context_used.target_drive.application_status, null);
      assert.equal(openIneligBody.data.context_used.target_drive.access_reason, 'open_active_drive');
      assert.equal(openIneligBody.data.context_used.target_drive.current_eligibility.eligible, false);
      assert.equal(openIneligBody.data.context_used.target_drive.current_eligibility.checks.cgpa, false);
      assert.equal(openIneligBody.data.context_used.target_drive.current_eligibility.checks.department, false);

      // Zero DB writes across all interview-prep calls
      const writeQueries = capturedQueries.filter((q) =>
        /^\s*(INSERT|UPDATE|DELETE)\b/i.test(q.sql)
      );
      assert.equal(writeQueries.length, 0);
    });

    it('accurately attributes SQL/Python source_basis across empty profile + Backend Developer, student skills, and drive requirements', async () => {
      // 19. Empty student skill profile + Backend Developer role -> SQL attributed to requested_role_topic (NEVER student_skill)
      installInterviewPrepDbMock({
        studentSkillsByStudent: { 14: [] },
        studentProjectsByStudent: { 14: [] },
      });
      const roleOnlyRes = await aiPost('/interview-prep', {
        userId: 9,
        body: { role: 'Backend Developer', question_count: 8 },
      });
      assert.equal(roleOnlyRes.status, 200);
      const roleOnlyBody = await roleOnlyRes.json();
      const roleSqlQuestions = roleOnlyBody.data.questions.filter(
        (q) => q.category === 'sql_python' && q.focus_tag === 'SQL'
      );
      assert.ok(roleSqlQuestions.length > 0, 'Expected SQL questions for Backend Developer role');
      for (const q of roleSqlQuestions) {
        assert.equal(q.source_basis, 'requested_role_topic');
      }
      assert.equal(
        roleOnlyBody.data.questions.some((q) => q.source_basis === 'student_skill'),
        false,
        'Empty student skill profile must never produce student_skill attribution'
      );

      // 20. Actual student SQL & Python skills (no drive) -> attributed to student_skill
      installInterviewPrepDbMock({
        studentSkillsByStudent: {
          15: [
            { skill_id: 2, skill_name: 'SQL', category: 'Database', proficiency: 'Advanced' },
            { skill_id: 5, skill_name: 'Python', category: 'Language', proficiency: 'Intermediate' },
          ],
        },
        studentProjectsByStudent: { 15: [] },
      });
      const studentSkillsRes = await aiPost('/interview-prep', {
        userId: 10,
        body: { categories: ['sql_python', 'behavioral'], question_count: 6 },
      });
      assert.equal(studentSkillsRes.status, 200);
      const studentSkillsBody = await studentSkillsRes.json();
      const spFromStudent = studentSkillsBody.data.questions.filter(
        (q) => q.category === 'sql_python'
      );
      assert.ok(spFromStudent.some((q) => q.focus_tag === 'SQL' && q.source_basis === 'student_skill'));
      assert.ok(spFromStudent.some((q) => q.focus_tag === 'Python' && q.source_basis === 'student_skill'));

      // 21. Drive-required SQL & Python (empty student skills) -> attributed to drive_requirement
      installInterviewPrepDbMock({
        studentSkillsByStudent: { 15: [] },
        studentProjectsByStudent: { 15: [] },
        driveSkillsByDrive: {
          50: [
            { drive_id: 50, skill_id: 2, skill_name: 'SQL', category: 'Database', is_mandatory: 1 },
            { drive_id: 50, skill_id: 5, skill_name: 'Python', category: 'Language', is_mandatory: 1 },
          ],
        },
      });
      const driveSkillsRes = await aiPost('/interview-prep', {
        userId: 10,
        body: { drive_id: 50, categories: ['sql_python', 'technical'], question_count: 6 },
      });
      assert.equal(driveSkillsRes.status, 200);
      const driveSkillsBody = await driveSkillsRes.json();
      const spFromDrive = driveSkillsBody.data.questions.filter(
        (q) => q.category === 'sql_python'
      );
      assert.ok(spFromDrive.some((q) => q.focus_tag === 'SQL' && q.source_basis === 'drive_requirement'));
      assert.ok(spFromDrive.some((q) => q.focus_tag === 'Python' && q.source_basis === 'drive_requirement'));
    });

    it('preserves deterministic valid interview-prep requests and enforces per-student rate limiting (429)', async () => {
      // 23. Valid interview-prep deterministic check
      installInterviewPrepDbMock({
        studentSkillsByStudent: {
          13: [{ skill_id: 1, skill_name: 'Node.js', category: 'Backend', proficiency: 'Advanced' }],
        },
      });

      const reqPayload = {
        role: 'Software Developer',
        topic: 'Node.js',
        categories: ['technical', 'behavioral'],
        question_count: 4,
      };
      const first = await aiPost('/interview-prep', { userId: 8, body: reqPayload });
      assert.equal(first.status, 200);
      const firstBody = await first.json();
      assert.equal(firstBody.data.meta.mode, 'deterministic');
      assert.equal(firstBody.data.meta.generated_insight, true);
      assert.equal(firstBody.data.meta.authoritative_db_record, false);

      const second = await aiPost('/interview-prep', { userId: 8, body: reqPayload });
      assert.equal(second.status, 200);
      assert.deepEqual(firstBody.data, (await second.json()).data);

      // Rate limit: 2 already sent for userId 8, max is 15 -> 16th returns 429
      let limitedStatus = null;
      for (let i = 0; i < 15; i += 1) {
        const r = await aiPost('/interview-prep', { userId: 8, body: reqPayload });
        if (r.status === 429) {
          limitedStatus = r.status;
          const body = await r.json();
          assert.equal(body.success, false);
          assert.match(body.error.message, /too many/i);
          break;
        }
        assert.equal(r.status, 200);
      }
      assert.equal(limitedStatus, 429);
    });
  });

  describe('4. Pure Service Unit Guarantees', () => {
    it('analyzeResumeText rejects unusable/short text with 422', () => {
      assert.throws(
        () => analyzeResumeText({ extractedText: 'Too short' }),
        (err) => err.statusCode === 422
      );
    });

    it('generateInterviewPrep with empty student profile produces grounded general questions without fabricating experience', () => {
      const result = generateInterviewPrep({
        studentSkills: [],
        studentProjects: [],
        role: null,
        topic: null,
        questionCount: 6,
      });
      assert.equal(result.meta.mode, 'deterministic');
      assert.equal(result.meta.generated_insight, true);
      assert.equal(result.meta.authoritative_db_record, false);
      assert.equal(result.questions.length, 6);
      assert.deepEqual(result.context_used.student_projects_considered, []);
      assert.ok(result.questions.every((q) => q.source_basis === 'general_placement'));
    });
  });
});
