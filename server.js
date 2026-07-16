const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const crypto = require('crypto');
const fs = require('fs/promises');
const fsSync = require('fs');
const express = require('express');
const mysql = require('mysql2/promise');
const PDFDocument = require('pdfkit');

const app = express();
const publicDir = path.join(__dirname, 'public');
const uploadsDir = path.join(publicDir, 'uploads');
const port = Number(process.env.PORT || 3000);
const sessionSecret = process.env.SESSION_SECRET || 'dev-only-change-this-secret';
const apiRateLimitWindowMs = Number(process.env.RATE_LIMIT_WINDOW_MS || 5 * 60 * 1000);
const apiRateLimitMax = Number(process.env.RATE_LIMIT_API_MAX || 120);
const authRateLimitMax = Number(process.env.RATE_LIMIT_AUTH_MAX || 10);
const answerRateLimitMax = Number(process.env.RATE_LIMIT_ANSWER_MAX || 10);
const enableLegacyAutosave = process.env.ENABLE_LEGACY_AUTOSAVE === '1';

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'soal_test_karyawan',
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true,
  charset: 'utf8mb4'
});

app.set('trust proxy', 1);

function requestIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.ip || req.socket.remoteAddress || 'unknown';
}

function createRateLimit(name, { windowMs, max, message }) {
  const buckets = new Map();

  return (req, res, next) => {
    const now = Date.now();
    const ip = requestIp(req);
    const key = `${name}:${ip}`;
    const bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    bucket.count += 1;
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
      res.status(429).json({ message });
      return;
    }

    if (buckets.size > 5000) {
      for (const [bucketKey, value] of buckets.entries()) {
        if (value.resetAt <= now) buckets.delete(bucketKey);
      }
    }

    next();
  };
}

const apiRateLimit = createRateLimit('api', {
  windowMs: apiRateLimitWindowMs,
  max: apiRateLimitMax,
  message: 'Terlalu banyak request. Coba lagi beberapa saat.'
});
const authRateLimit = createRateLimit('auth', {
  windowMs: 15 * 60 * 1000,
  max: authRateLimitMax,
  message: 'Terlalu banyak percobaan. Coba lagi beberapa menit.'
});
const answerRateLimit = createRateLimit('answer', {
  windowMs: 60 * 1000,
  max: answerRateLimitMax,
  message: 'Terlalu banyak penyimpanan jawaban. Tunggu sebentar.'
});

app.use(express.json({ limit: '8mb' }));
app.use((req, res, next) => {
  if (['/app.js', '/styles.css', '/client.html', '/admin.html', '/index.html'].includes(req.path)) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
  }
  next();
});
app.use(express.static(publicDir, { index: false }));
app.use('/api', apiRateLimit);

function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role
  };
}

function parseCookies(cookieHeader = '') {
  return cookieHeader.split(';').reduce((cookies, item) => {
    const index = item.indexOf('=');
    if (index === -1) return cookies;
    const key = item.slice(0, index).trim();
    const value = item.slice(index + 1).trim();
    cookies[key] = decodeURIComponent(value);
    return cookies;
  }, {});
}

function hmac(value) {
  return crypto.createHmac('sha256', sessionSecret).update(value).digest('base64url');
}

function createSessionToken(user) {
  const payload = {
    id: user.id,
    role: user.role,
    exp: Date.now() + 1000 * 60 * 60 * 10
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac(body)}`;
}

function readSession(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies.session;
  if (!token || !token.includes('.')) return null;

  const [body, signature] = token.split('.');
  const expected = hmac(body);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=36000${secure}`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
}

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, key) => {
      if (error) reject(error);
      else resolve(key.toString('hex'));
    });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt);
  return `scrypt$${salt}$${hash}`;
}

async function verifyPassword(password, storedHash) {
  const [scheme, salt, hash] = String(storedHash || '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = await scrypt(password, salt);
  const a = Buffer.from(candidate, 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function slugify(value) {
  const slug = String(value || '')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
  return slug || `test-${Date.now()}`;
}

async function uniqueSlug(value, exceptId = null) {
  const base = slugify(value);
  let candidate = base;
  let suffix = 2;

  while (true) {
    const rows = await query(
      'SELECT id FROM tests WHERE slug = ? AND (? IS NULL OR id <> ?) LIMIT 1',
      [candidate, exceptId, exceptId]
    );
    if (!rows.length) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
}

function numberValue(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function nullableNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function boolValue(value) {
  return value === true || value === 1 || value === '1' || value === 'true' ? 1 : 0;
}

function generateAccessCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

async function ensureColumn(tableName, columnName, definition) {
  const dbName = process.env.DB_NAME || 'soal_test_karyawan';
  const rows = await query(
    `SELECT COUNT(*) AS total
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [dbName, tableName, columnName]
  );

  if (Number(rows[0].total) === 0) {
    await query(`ALTER TABLE \`${tableName}\` ADD COLUMN ${definition}`);
  }
}

async function ensureRuntimeMigrations() {
  await ensureColumn('tests', 'access_code', 'access_code CHAR(6) NULL AFTER duration_minutes');
  await ensureColumn('tests', 'access_code_refreshed_at', 'access_code_refreshed_at TIMESTAMP NULL AFTER access_code');
  await ensureColumn('attempts', 'candidate_phone', 'candidate_phone VARCHAR(60) NULL AFTER position_name');
  await ensureColumn('answers', 'correction_note', 'correction_note TEXT NULL AFTER score');
  await ensureColumn('answers', 'reviewed_at', 'reviewed_at TIMESTAMP NULL AFTER correction_note');

  const activeWithoutCode = await query('SELECT id FROM tests WHERE is_active = 1 AND (access_code IS NULL OR access_code = "")');
  for (const test of activeWithoutCode) {
    await query('UPDATE tests SET access_code = ?, access_code_refreshed_at = CURRENT_TIMESTAMP WHERE id = ?', [
      generateAccessCode(),
      test.id
    ]);
  }
}

function parseConfig(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value;
}

function stringifyConfig(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    JSON.parse(value);
    return value;
  }
  return JSON.stringify(value);
}

function normalizeAnswer(answer, caseSensitive) {
  let value = String(answer || '').trim().replace(/\s+/g, ' ');
  if (!caseSensitive) value = value.toLowerCase();
  return value;
}

function answerKeys(answerKey, caseSensitive) {
  return String(answerKey || '')
    .split(/\r?\n|\|/)
    .map((item) => normalizeAnswer(item, caseSensitive))
    .filter(Boolean);
}

function extractAttemptToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return req.headers['x-attempt-token'] || req.body?.token || req.query?.token || '';
}

function hashAttemptToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function requireAdmin(req, res, next) {
  try {
    const session = readSession(req);
    if (!session || session.role !== 'admin') {
      res.status(401).json({ message: 'Sesi admin tidak valid.' });
      return;
    }

    const rows = await query(
      'SELECT id, name, email, role FROM users WHERE id = ? AND role = ? AND is_active = 1 LIMIT 1',
      [session.id, 'admin']
    );

    if (!rows.length) {
      res.status(401).json({ message: 'Sesi admin tidak valid.' });
      return;
    }

    req.user = rows[0];
    next();
  } catch (error) {
    next(error);
  }
}

function groupBy(items, key) {
  return items.reduce((map, item) => {
    const id = item[key];
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(item);
    return map;
  }, new Map());
}

async function loadTestById(testId, options = {}) {
  const testRows = await query(
    'SELECT id, title, slug, description, duration_minutes, access_code, access_code_refreshed_at, is_active, created_at, updated_at FROM tests WHERE id = ? LIMIT 1',
    [testId]
  );
  if (!testRows.length) return null;

  const test = {
    ...testRows[0],
    duration_minutes: testRows[0].duration_minutes,
    access_code: options.admin ? testRows[0].access_code : undefined,
    access_code_refreshed_at: options.admin ? testRows[0].access_code_refreshed_at : undefined,
    is_active: Boolean(testRows[0].is_active),
    sections: []
  };

  const sections = await query(
    'SELECT id, test_id, title, instructions, points, sort_order FROM sections WHERE test_id = ? ORDER BY sort_order, id',
    [test.id]
  );

  if (!sections.length) return test;

  const sectionIds = sections.map((section) => section.id);
  const placeholders = sectionIds.map(() => '?').join(',');
  const questions = await query(
    `SELECT id, section_id, type, prompt, helper_text, image_url, config_json, points, answer_key, case_sensitive, required, sort_order
     FROM questions
     WHERE section_id IN (${placeholders})
     ORDER BY sort_order, id`,
    sectionIds
  );

  let optionsByQuestion = new Map();
  if (questions.length) {
    const questionIds = questions.map((question) => question.id);
    const optionPlaceholders = questionIds.map(() => '?').join(',');
    const optionRows = await query(
      `SELECT id, question_id, label, value, is_correct, sort_order
       FROM question_options
       WHERE question_id IN (${optionPlaceholders})
       ORDER BY sort_order, id`,
      questionIds
    );
    optionsByQuestion = groupBy(optionRows, 'question_id');
  }

  const questionsBySection = groupBy(questions, 'section_id');
  test.sections = sections.map((section) => ({
    ...section,
    points: Number(section.points || 0),
    questions: (questionsBySection.get(section.id) || []).map((question) => ({
      id: question.id,
      section_id: question.section_id,
      type: question.type,
      prompt: question.prompt,
      helper_text: question.helper_text,
      image_url: question.image_url,
      config: parseConfig(question.config_json),
      points: Number(question.points || 0),
      answer_key: options.admin ? question.answer_key : undefined,
      case_sensitive: options.admin ? Boolean(question.case_sensitive) : undefined,
      required: Boolean(question.required),
      sort_order: question.sort_order,
      options: (optionsByQuestion.get(question.id) || []).map((option) => ({
        id: option.id,
        question_id: option.question_id,
        label: option.label,
        value: option.value,
        is_correct: options.admin ? Boolean(option.is_correct) : undefined,
        sort_order: option.sort_order
      }))
    }))
  }));

  return test;
}

function stripTestForClient(test) {
  return {
    ...test,
    sections: test.sections.map((section) => ({
      ...section,
      questions: section.questions.map((question) => ({
        id: question.id,
        section_id: question.section_id,
        type: question.type,
        prompt: question.prompt,
        helper_text: question.helper_text,
        image_url: question.image_url,
        config: question.config,
        points: question.points,
        required: question.required,
        sort_order: question.sort_order,
        options: question.options.map((option) => ({
          id: option.id,
          question_id: option.question_id,
          label: option.label,
          value: option.value,
          sort_order: option.sort_order
        }))
      }))
    }))
  };
}

function maxScore(test) {
  return test.sections.reduce((sectionTotal, section) => {
    return sectionTotal + section.questions.reduce((questionTotal, question) => questionTotal + Number(question.points || 0), 0);
  }, 0);
}

async function getAttemptForToken(attemptId, req) {
  const token = extractAttemptToken(req);
  if (!token) return null;

  const rows = await query('SELECT * FROM attempts WHERE id = ? AND token_hash = ? LIMIT 1', [attemptId, hashAttemptToken(token)]);
  return rows[0] || null;
}

async function gradeQuestion(question, answer) {
  const selectedOptionId = nullableNumber(answer.selectedOptionId ?? answer.selected_option_id);
  const answerText = String(answer.answerText ?? answer.answer_text ?? '');
  let isCorrect = null;

  if (question.type === 'multiple_choice') {
    if (selectedOptionId) {
      const optionRows = await query(
        'SELECT is_correct FROM question_options WHERE id = ? AND question_id = ? LIMIT 1',
        [selectedOptionId, question.id]
      );
      isCorrect = optionRows.length ? Boolean(optionRows[0].is_correct) : false;
    }
  } else {
    const keys = answerKeys(question.answer_key, Boolean(question.case_sensitive));
    if (keys.length) {
      isCorrect = keys.includes(normalizeAnswer(answerText, Boolean(question.case_sensitive)));
    }
  }

  return {
    selectedOptionId,
    answerText,
    isCorrect,
    score: isCorrect === true ? Number(question.points || 0) : 0
  };
}

async function saveAnswer(attempt, questionId, answer) {
  const questionRows = await query(
    `SELECT q.*, s.test_id
     FROM questions q
     JOIN sections s ON s.id = q.section_id
     WHERE q.id = ? LIMIT 1`,
    [questionId]
  );

  if (!questionRows.length || questionRows[0].test_id !== attempt.test_id) return null;

  const graded = await gradeQuestion(questionRows[0], answer);
  await query(
    `INSERT INTO answers (attempt_id, question_id, selected_option_id, answer_text, is_correct, score)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       selected_option_id = VALUES(selected_option_id),
       answer_text = VALUES(answer_text),
       is_correct = VALUES(is_correct),
       score = VALUES(score),
       updated_at = CURRENT_TIMESTAMP`,
    [
      attempt.id,
      questionId,
      graded.selectedOptionId,
      graded.answerText,
      graded.isCorrect === null ? null : boolValue(graded.isCorrect),
      graded.score
    ]
  );

  return graded;
}

async function submitAttempt(attempt) {
  const questionRows = await query(
    `SELECT q.*
     FROM questions q
     JOIN sections s ON s.id = q.section_id
     WHERE s.test_id = ?
     ORDER BY s.sort_order, q.sort_order, q.id`,
    [attempt.test_id]
  );
  const answerRows = await query('SELECT * FROM answers WHERE attempt_id = ?', [attempt.id]);
  const answersByQuestion = new Map(answerRows.map((answer) => [answer.question_id, answer]));

  let total = 0;
  let maximum = 0;

  for (const question of questionRows) {
    maximum += Number(question.points || 0);
    const answer = answersByQuestion.get(question.id);
    if (!answer) continue;

    const graded = await gradeQuestion(question, answer);
    total += graded.score;
    await query(
      `UPDATE answers
       SET is_correct = ?, score = ?, updated_at = CURRENT_TIMESTAMP
       WHERE attempt_id = ? AND question_id = ?`,
      [graded.isCorrect === null ? null : boolValue(graded.isCorrect), graded.score, attempt.id, question.id]
    );
  }

  await query(
    `UPDATE attempts
     SET status = 'submitted', submitted_at = CURRENT_TIMESTAMP, total_score = ?, max_score = ?
     WHERE id = ?`,
    [total, maximum, attempt.id]
  );

  const percentage = maximum > 0 ? Math.round((total / maximum) * 10000) / 100 : 0;
  return { total_score: total, max_score: maximum, percentage, passed: percentage >= 70 };
}

async function recalculateAttemptScore(attemptId) {
  const rows = await query('SELECT COALESCE(SUM(score), 0) AS total FROM answers WHERE attempt_id = ?', [attemptId]);
  const total = Number(rows[0].total || 0);
  await query('UPDATE attempts SET total_score = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [total, attemptId]);
  return total;
}

function pdfSafeText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[()\\]/g, (char) => `\\${char}`);
}

function formatNumberForPdf(value) {
  return Number(value || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

function wrapPdfLine(value, width = 92) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return [''];
  const words = text.split(' ');
  const lines = [];
  let current = '';

  for (const word of words) {
    if ((current + ' ' + word).trim().length > width) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = (current + ' ' + word).trim();
    }
  }

  if (current) lines.push(current);
  return lines;
}

function createSimplePdf(lines) {
  const pageLines = [];
  let current = [];
  for (const line of lines) {
    for (const wrapped of wrapPdfLine(line)) {
      if (current.length >= 55) {
        pageLines.push(current);
        current = [];
      }
      current.push(wrapped);
    }
  }
  if (current.length) pageLines.push(current);
  if (!pageLines.length) pageLines.push(['']);

  const objects = [];
  const pageRefs = [];
  const fontObj = 3 + pageLines.length * 2;

  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = null;

  pageLines.forEach((page, index) => {
    const pageObj = 3 + index * 2;
    const contentObj = pageObj + 1;
    pageRefs.push(`${pageObj} 0 R`);

    const text = [
      'BT',
      '/F1 10 Tf',
      '50 790 Td',
      '13 TL',
      ...page.map((line) => `(${pdfSafeText(line)}) Tj T*`),
      'ET'
    ].join('\n');

    objects[pageObj] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontObj} 0 R >> >> /Contents ${contentObj} 0 R >>`;
    objects[contentObj] = `<< /Length ${Buffer.byteLength(text, 'latin1')} >>\nstream\n${text}\nendstream`;
  });

  objects[2] = `<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pageRefs.length} >>`;
  objects[fontObj] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>';

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 1; i < objects.length; i += 1) {
    if (!objects[i]) continue;
    offsets[i] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i += 1) {
    pdf += `${String(offsets[i] || 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

function formatStatusForPdf(value) {
  const status = String(value || '').toLowerCase();
  if (status === 'in_progress') return 'MENGERJAKAN';
  if (status === 'submitted') return 'DIKUMPULKAN';
  return String(value || '-').toUpperCase();
}

function cleanQuestionPromptForPdf(prompt) {
  return String(prompt || '').replace(/^\s*\d+\s*[\.)-]\s*/, '').trim();
}

function formatDateForPdf(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(value));
}

function resolvePublicAsset(assetUrl) {
  if (!assetUrl || !String(assetUrl).startsWith('/')) return null;
  const resolved = path.resolve(publicDir, `.${assetUrl}`);
  if (!resolved.startsWith(path.resolve(publicDir))) return null;
  return fsSync.existsSync(resolved) ? resolved : null;
}

function collectPdfBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

function ensurePdfSpace(doc, height) {
  if (doc.y + height > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
  }
}

function drawInfoCell(doc, label, value, x, y, width, height = 42) {
  doc
    .rect(x, y, width, height)
    .fillAndStroke('#f8fafb', '#dce3e5')
    .fillColor('#687579')
    .font('Helvetica-Bold')
    .fontSize(7)
    .text(label.toUpperCase(), x + 8, y + 7, { width: width - 16 })
    .fillColor('#1d2528')
    .font('Helvetica')
    .fontSize(9)
    .text(String(value || '-'), x + 8, y + 20, { width: width - 16, height: height - 22 });
}

function drawSwatchForPdf(doc, config, x, y, width = 120, height = 46) {
  const colors = Array.isArray(config?.colors) && config.colors.length ? config.colors : ['#ffffff'];
  const safeColors = colors.map((color) => /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#ffffff');
  const blockHeight = config?.layout === 'stacked' ? height / safeColors.length : height;
  const blockWidth = config?.layout === 'stacked' ? width : width / safeColors.length;

  safeColors.forEach((color, index) => {
    const bx = config?.layout === 'stacked' ? x : x + blockWidth * index;
    const by = config?.layout === 'stacked' ? y + blockHeight * index : y;
    doc.rect(bx, by, blockWidth, blockHeight).fill(color);
  });
  doc.rect(x, y, width, height).stroke('#9aa7ab');
}

async function createAttemptPdf(attempt, test, answers) {
  const answerMap = new Map(answers.map((answer) => [answer.question_id, answer]));
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: 28,
    info: {
      Title: `Hasil Test ${attempt.candidate_name}`,
      Author: 'Test Calon Karyawan'
    }
  });
  const bufferPromise = collectPdfBuffer(doc);
  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const left = doc.page.margins.left;
  const right = left + pageWidth;
  const bottom = doc.page.height - doc.page.margins.bottom;
  const compact = (value, max = 34) => {
    const text = String(value || '-').replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max - 1)}...` : text;
  };
  const compactToWidth = (value, width, fontSize, font = 'Helvetica') => {
    const text = String(value || '-').replace(/\s+/g, ' ').trim() || '-';
    doc.font(font).fontSize(fontSize);
    if (doc.widthOfString(text) <= width) return text;

    let low = 0;
    let high = text.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const candidate = `${text.slice(0, mid).trimEnd()}...`;
      if (doc.widthOfString(candidate) <= width) low = mid;
      else high = mid - 1;
    }
    return `${text.slice(0, Math.max(0, low)).trimEnd()}...`;
  };
  const answerKeyFor = (question) => {
    if (question.answer_key) {
      return String(question.answer_key)
        .split('|')
        .map((item) => item.trim())
        .filter(Boolean)
        .join(' / ') || '-';
    }
    const keys = question.options?.filter((option) => option.is_correct).map((option) => option.label) || [];
    return keys.join(', ') || '-';
  };

  const rows = [];
  let correctCount = 0;
  let wrongCount = 0;
  let manualCount = 0;
  let emptyCount = 0;
  let sectionNo = 0;

  for (const section of test.sections) {
    sectionNo += 1;
    for (const question of section.questions) {
      const answer = answerMap.get(question.id);
      const answerValue = answer?.selected_label || answer?.answer_text || '';
      const status = !answer || !String(answerValue).trim()
        ? 'KOSONG'
        : answer.is_correct === null || answer.is_correct === undefined
          ? 'MANUAL'
          : Number(answer.is_correct) === 1
            ? 'BENAR'
            : 'SALAH';
      if (status === 'BENAR') correctCount += 1;
      else if (status === 'SALAH') wrongCount += 1;
      else if (status === 'KOSONG') emptyCount += 1;
      else manualCount += 1;

      rows.push({
        section,
        sectionNo,
        question,
        answer,
        answerValue: answerValue || '-',
        key: answerKeyFor(question),
        status,
        score: Number(answer?.score || 0),
        maxScore: Number(question.points || 0)
      });
    }
  }

  const scorePercent = Number(attempt.max_score || 0) > 0
    ? Math.round((Number(attempt.total_score || 0) / Number(attempt.max_score || 0)) * 10000) / 100
    : 0;

  const headerTop = 18;
  doc
    .rect(left, headerTop, pageWidth, 36)
    .fillAndStroke('#f4f8f8', '#cfdadd')
    .fillColor('#1d2528')
    .font('Helvetica-Bold')
    .fontSize(13)
    .text('HASIL TEST CALON KARYAWAN', left + 12, headerTop + 8, { width: pageWidth / 2 })
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#5f6f73')
    .text('PT. TRIKELA OTOELEKTRINDO PERKASA', left + 12, headerTop + 24, { width: pageWidth / 2 });

  let y = headerTop + 48;
  const lineHeight = 11;
  const detailWidth = pageWidth - 150;
  const mid = left + detailWidth / 2 + 12;
  const labelWidth = 68;
  const valueWidth = detailWidth / 2 - labelWidth - 18;
  const detail = (label, value, x, row, max = 34) => {
    const rowY = y + row * lineHeight;
    doc
      .font('Helvetica-Bold')
      .fontSize(7)
      .fillColor('#687579')
      .text(label.toUpperCase(), x, rowY, { width: labelWidth })
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#1d2528')
      .text(compact(value, max), x + labelWidth, rowY, { width: valueWidth });
  };

  detail('Nama', attempt.candidate_name, left, 0, 40);
  detail('TTL', attempt.candidate_birth || '-', left, 1);
  detail('Bagian', attempt.position_name || '-', left, 2);
  detail('WhatsApp', attempt.candidate_phone || '-', left, 3);
  detail('Test', attempt.test_title, mid, 0, 40);
  detail('Tanggal', formatDateForPdf(attempt.started_at), mid, 1);
  detail('Status', formatStatusForPdf(attempt.status), mid, 2);
  detail('Jumlah Soal', rows.length, mid, 3);

  const scoreBoxX = right - 126;
  doc
    .rect(scoreBoxX, y, 126, 44)
    .fillAndStroke('#ffffff', '#cfdadd')
    .font('Helvetica-Bold')
    .fontSize(7)
    .fillColor('#687579')
    .text('NILAI AKHIR', scoreBoxX + 10, y + 7, { width: 106, align: 'center' })
    .fontSize(18)
    .fillColor('#147d73')
    .text(`${formatNumberForPdf(attempt.total_score)} / ${formatNumberForPdf(attempt.max_score)}`, scoreBoxX + 10, y + 17, { width: 106, align: 'center' })
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#687579')
    .text(`${formatNumberForPdf(scorePercent)}%`, scoreBoxX + 10, y + 36, { width: 106, align: 'center' });

  y += 56;
  doc
    .rect(left, y, pageWidth, 20)
    .fillAndStroke('#ffffff', '#dce3e5')
    .font('Helvetica-Bold')
    .fontSize(7)
    .fillColor('#687579')
    .text('RINGKASAN', left + 8, y + 7, { width: 70 })
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#1d2528')
    .text(`Benar ${correctCount}   Salah ${wrongCount}   Kosong ${emptyCount}   Total ${rows.length}`, left + 82, y + 6, { width: 260 });

  y += 28;
  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .fillColor('#1d2528')
    .text('Rincian Jawaban', left, y);
  y += 12;

  const columns = [
    ['No', 22],
    ['Bagian', 92],
    ['Soal', 252],
    ['Jawaban', 136],
    ['Kunci', 128],
    ['Skor', 50],
    ['Status', pageWidth - 22 - 92 - 252 - 136 - 128 - 50]
  ];
  const headerHeight = 13;
  doc.rect(left, y, pageWidth, headerHeight).fill('#147d73');
  let x = left;
  columns.forEach(([label, width]) => {
    doc
      .font('Helvetica-Bold')
      .fontSize(6)
      .fillColor('#ffffff')
      .text(label.toUpperCase(), x + 3, y + 4, { width: width - 6, height: headerHeight - 4 });
    x += width;
  });
  y += headerHeight;

  const availableHeight = bottom - y - 16;
  const rowHeight = Math.max(6.4, Math.min(9.8, Math.floor((availableHeight / Math.max(rows.length, 1)) * 10) / 10));
  const rowFont = rowHeight <= 6.8 ? 4.7 : rowHeight <= 8 ? 5.2 : 5.8;
  const maxRows = Math.max(0, Math.floor(availableHeight / rowHeight));
  const printedRows = rows.slice(0, maxRows);

  printedRows.forEach((row, index) => {
    const fill = index % 2 === 0 ? '#ffffff' : '#f8fafb';
    doc.rect(left, y, pageWidth, rowHeight).fill(fill);
    x = left;
    const values = [
      String(index + 1),
      compactToWidth(row.section.title, columns[1][1] - 6, rowFont),
      compactToWidth(cleanQuestionPromptForPdf(row.question.prompt), columns[2][1] - 6, rowFont),
      compactToWidth(row.answerValue, columns[3][1] - 6, rowFont),
      compactToWidth(row.key, columns[4][1] - 6, rowFont),
      `${formatNumberForPdf(row.score)}/${formatNumberForPdf(row.maxScore)}`,
      row.status
    ];
    values.forEach((value, colIndex) => {
      const width = columns[colIndex][1];
      doc
        .font(colIndex === 0 ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(rowFont)
        .fillColor(row.status === 'SALAH' && colIndex === 6 ? '#b33434' : '#1d2528')
        .text(value, x + 3, y + 1.8, { width: width - 6, height: rowHeight - 2, lineBreak: false });
      x += width;
    });
    doc.moveTo(left, y + rowHeight).lineTo(right, y + rowHeight).stroke('#edf1f2');
    y += rowHeight;
  });

  if (rows.length > printedRows.length) {
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor('#b56a19')
      .text(`Catatan: ${rows.length - printedRows.length} baris tidak tercetak karena format dibatasi satu lembar. Detail lengkap tetap tersedia di halaman admin.`, left, y + 5, { width: pageWidth });
  }

  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#687579')
    .text(`Dicetak: ${formatDateForPdf(new Date())}`, left, bottom - 9, { width: pageWidth / 2 });

  doc.end();
  return bufferPromise;
}

app.get('/api/health', async (req, res) => {
  try {
    await query('SELECT 1 AS ok');
    res.json({ ok: true, database: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ ok: false, database: false, message: 'Database tidak terhubung.' });
  }
});

app.post('/api/auth/login', authRateLimit, asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const rows = await query('SELECT * FROM users WHERE email = ? AND is_active = 1 LIMIT 1', [email]);
  const user = rows[0];

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    res.status(401).json({ message: 'Email atau password salah.' });
    return;
  }

  const token = createSessionToken(user);
  setSessionCookie(res, token);
  res.json({ user: publicUser(user) });
}));

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', asyncHandler(async (req, res) => {
  const session = readSession(req);
  if (!session) {
    res.json({ user: null });
    return;
  }

  const rows = await query('SELECT id, name, email, role FROM users WHERE id = ? AND is_active = 1 LIMIT 1', [session.id]);
  res.json({ user: publicUser(rows[0]) });
}));

app.get('/api/tests', asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT t.id, t.title, t.slug, t.description, t.duration_minutes, COUNT(q.id) AS question_count
     FROM tests t
     LEFT JOIN sections s ON s.test_id = t.id
     LEFT JOIN questions q ON q.section_id = s.id
     WHERE t.is_active = 1
     GROUP BY t.id
     ORDER BY t.created_at DESC`
  );
  res.json({ tests: rows });
}));

app.get('/api/tests/:slug', asyncHandler(async (req, res) => {
  const rows = await query('SELECT id FROM tests WHERE slug = ? AND is_active = 1 LIMIT 1', [req.params.slug]);
  if (!rows.length) {
    res.status(404).json({ message: 'Test tidak ditemukan.' });
    return;
  }

  const test = await loadTestById(rows[0].id);
  res.json({ test: stripTestForClient(test) });
}));

app.post('/api/tests/:slug/attempts', authRateLimit, asyncHandler(async (req, res) => {
  const candidateName = String(req.body.candidateName || '').trim();
  const candidateBirth = String(req.body.candidateBirth || '').trim();
  const positionName = String(req.body.positionName || '').trim();
  const candidatePhone = String(req.body.candidatePhone || '').trim();
  const accessCode = String(req.body.accessCode || '').trim();

  if (!candidateName || !candidateBirth || !positionName || !candidatePhone) {
    res.status(422).json({ message: 'Nama, TTL, bagian yang dilamar, dan nomor WhatsApp wajib diisi.' });
    return;
  }

  if (!/^\d{6}$/.test(accessCode)) {
    res.status(422).json({ message: 'Token test harus 6 digit angka.' });
    return;
  }

  const rows = await query('SELECT id, access_code FROM tests WHERE slug = ? AND is_active = 1 LIMIT 1', [req.params.slug]);
  if (!rows.length) {
    res.status(404).json({ message: 'Test tidak ditemukan.' });
    return;
  }

  if (!rows[0].access_code || rows[0].access_code !== accessCode) {
    res.status(403).json({ message: 'Token test tidak valid.' });
    return;
  }

  const test = await loadTestById(rows[0].id);
  const token = crypto.randomBytes(32).toString('base64url');
  const insert = await query(
    `INSERT INTO attempts (test_id, candidate_name, candidate_birth, position_name, candidate_phone, token_hash, max_score)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      test.id,
      candidateName,
      candidateBirth,
      positionName,
      candidatePhone,
      hashAttemptToken(token),
      maxScore(test)
    ]
  );

  res.status(201).json({
    attempt: { id: insert.insertId, token, status: 'in_progress', started_at: new Date().toISOString(), candidate_name: candidateName },
    test: stripTestForClient(test)
  });
}));

app.get('/api/attempts/:id', asyncHandler(async (req, res) => {
  const attempt = await getAttemptForToken(req.params.id, req);
  if (!attempt) {
    res.status(404).json({ message: 'Attempt tidak ditemukan.' });
    return;
  }

  const test = await loadTestById(attempt.test_id);
  const answers = await query('SELECT question_id, selected_option_id, answer_text FROM answers WHERE attempt_id = ?', [attempt.id]);
  res.json({ attempt, test: stripTestForClient(test), answers });
}));

app.put('/api/attempts/:id/answers/:questionId', answerRateLimit, asyncHandler(async (req, res) => {
  if (!enableLegacyAutosave) {
    res.status(410).json({ message: 'Autosave lama dinonaktifkan. Refresh halaman lalu kumpulkan test.' });
    return;
  }

  const attempt = await getAttemptForToken(req.params.id, req);
  if (!attempt) {
    res.status(404).json({ message: 'Attempt tidak ditemukan.' });
    return;
  }

  if (attempt.status === 'submitted') {
    res.status(409).json({ message: 'Test sudah dikumpulkan.' });
    return;
  }

  const graded = await saveAnswer(attempt, Number(req.params.questionId), req.body);
  if (!graded) {
    res.status(404).json({ message: 'Soal tidak ditemukan.' });
    return;
  }

  res.json({ ok: true, saved: true });
}));

app.put('/api/attempts/:id/answers', answerRateLimit, asyncHandler(async (req, res) => {
  const attempt = await getAttemptForToken(req.params.id, req);
  if (!attempt) {
    res.status(404).json({ message: 'Attempt tidak ditemukan.' });
    return;
  }

  if (attempt.status === 'submitted') {
    res.status(409).json({ message: 'Test sudah dikumpulkan.' });
    return;
  }

  const answers = Array.isArray(req.body.answers) ? req.body.answers : [];
  if (answers.length > 300) {
    res.status(422).json({ message: 'Terlalu banyak jawaban dalam satu request.' });
    return;
  }

  let saved = 0;
  for (const answer of answers) {
    const questionId = Number(answer.questionId || answer.question_id);
    if (!Number.isInteger(questionId) || questionId <= 0) continue;
    const result = await saveAnswer(attempt, questionId, answer);
    if (result) saved += 1;
  }

  res.json({ ok: true, saved });
}));

app.post('/api/attempts/:id/submit', asyncHandler(async (req, res) => {
  const attempt = await getAttemptForToken(req.params.id, req);
  if (!attempt) {
    res.status(404).json({ message: 'Attempt tidak ditemukan.' });
    return;
  }

  const result = await submitAttempt(attempt);
  res.json({ attempt: { id: attempt.id, status: 'submitted', ...result } });
}));

app.get('/api/admin/me', requireAdmin, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

app.post('/api/admin/uploads/image', requireAdmin, asyncHandler(async (req, res) => {
  const dataUrl = String(req.body.dataUrl || '');
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([a-zA-Z0-9+/=]+)$/);
  if (!match) {
    res.status(422).json({ message: 'File harus berupa gambar PNG, JPG, WEBP, atau GIF.' });
    return;
  }

  const ext = match[1] === 'jpeg' || match[1] === 'jpg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 5 * 1024 * 1024) {
    res.status(422).json({ message: 'Ukuran gambar maksimal 5 MB.' });
    return;
  }

  await fs.mkdir(uploadsDir, { recursive: true });
  const fileName = `question-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const targetPath = path.join(uploadsDir, fileName);
  await fs.writeFile(targetPath, buffer);

  res.status(201).json({ image_url: `/uploads/${fileName}` });
}));

app.get('/api/admin/users', requireAdmin, asyncHandler(async (req, res) => {
  const users = await query(
    'SELECT id, name, email, role, is_active, created_at FROM users ORDER BY created_at DESC, id DESC'
  );
  res.json({ users: users.map((user) => ({ ...user, is_active: Boolean(user.is_active) })) });
}));

app.post('/api/admin/users', requireAdmin, asyncHandler(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');

  if (!name || !email || !password) {
    res.status(422).json({ message: 'Nama, email, dan password admin wajib diisi.' });
    return;
  }

  if (password.length < 6) {
    res.status(422).json({ message: 'Password minimal 6 karakter.' });
    return;
  }

  try {
    const result = await query(
      `INSERT INTO users (name, email, password_hash, role, is_active)
       VALUES (?, ?, ?, 'admin', 1)`,
      [name, email, await hashPassword(password)]
    );
    res.status(201).json({ user: { id: result.insertId, name, email, role: 'admin', is_active: true } });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      res.status(409).json({ message: 'Email admin sudah terdaftar.' });
      return;
    }
    throw error;
  }
}));

app.get('/api/admin/tests', requireAdmin, asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT t.id, t.title, t.slug, t.description, t.duration_minutes, t.access_code, t.access_code_refreshed_at, t.is_active, t.created_at,
            COUNT(DISTINCT q.id) AS question_count,
            COUNT(DISTINCT a.id) AS attempt_count
     FROM tests t
     LEFT JOIN sections s ON s.test_id = t.id
     LEFT JOIN questions q ON q.section_id = s.id
     LEFT JOIN attempts a ON a.test_id = t.id
     GROUP BY t.id
     ORDER BY t.created_at DESC`
  );
  res.json({ tests: rows.map((test) => ({ ...test, is_active: Boolean(test.is_active) })) });
}));

app.post('/api/admin/tests', requireAdmin, asyncHandler(async (req, res) => {
  const title = String(req.body.title || '').trim();
  if (!title) {
    res.status(422).json({ message: 'Judul test wajib diisi.' });
    return;
  }

  const slug = await uniqueSlug(req.body.slug || title);
  const isActive = boolValue(req.body.is_active ?? true);
  const accessCode = isActive ? generateAccessCode() : null;
  const result = await query(
    `INSERT INTO tests (title, slug, description, duration_minutes, access_code, access_code_refreshed_at, is_active)
     VALUES (?, ?, ?, ?, ?, ${accessCode ? 'CURRENT_TIMESTAMP' : 'NULL'}, ?)`,
    [
      title,
      slug,
      String(req.body.description || '').trim(),
      nullableNumber(req.body.duration_minutes),
      accessCode,
      isActive
    ]
  );

  res.status(201).json({ test: await loadTestById(result.insertId, { admin: true }) });
}));

app.get('/api/admin/tests/:id', requireAdmin, asyncHandler(async (req, res) => {
  const test = await loadTestById(req.params.id, { admin: true });
  if (!test) {
    res.status(404).json({ message: 'Test tidak ditemukan.' });
    return;
  }
  res.json({ test });
}));

app.put('/api/admin/tests/:id', requireAdmin, asyncHandler(async (req, res) => {
  const current = await loadTestById(req.params.id, { admin: true });
  if (!current) {
    res.status(404).json({ message: 'Test tidak ditemukan.' });
    return;
  }

  const title = String(req.body.title || '').trim();
  if (!title) {
    res.status(422).json({ message: 'Judul test wajib diisi.' });
    return;
  }

  const slug = await uniqueSlug(req.body.slug || title, current.id);
  const isActive = boolValue(req.body.is_active);
  const shouldGenerateCode = isActive && (!current.is_active || !current.access_code);
  await query(
    `UPDATE tests
     SET title = ?, slug = ?, description = ?, duration_minutes = ?, is_active = ?,
         access_code = CASE WHEN ? = 1 THEN ? ELSE access_code END,
         access_code_refreshed_at = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE access_code_refreshed_at END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [
      title,
      slug,
      String(req.body.description || '').trim(),
      nullableNumber(req.body.duration_minutes),
      isActive,
      shouldGenerateCode ? 1 : 0,
      shouldGenerateCode ? generateAccessCode() : current.access_code,
      shouldGenerateCode ? 1 : 0,
      current.id
    ]
  );

  res.json({ test: await loadTestById(current.id, { admin: true }) });
}));

app.post('/api/admin/tests/:id/token', requireAdmin, asyncHandler(async (req, res) => {
  const current = await loadTestById(req.params.id, { admin: true });
  if (!current) {
    res.status(404).json({ message: 'Test tidak ditemukan.' });
    return;
  }

  const accessCode = generateAccessCode();
  await query(
    'UPDATE tests SET access_code = ?, access_code_refreshed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [accessCode, current.id]
  );

  res.json({ access_code: accessCode, test: await loadTestById(current.id, { admin: true }) });
}));

app.delete('/api/admin/tests/:id', requireAdmin, asyncHandler(async (req, res) => {
  await query('DELETE FROM tests WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

app.post('/api/admin/tests/:testId/sections', requireAdmin, asyncHandler(async (req, res) => {
  const result = await query(
    `INSERT INTO sections (test_id, title, instructions, points, sort_order)
     VALUES (?, ?, ?, ?, ?)`,
    [
      req.params.testId,
      String(req.body.title || 'Section baru').trim(),
      String(req.body.instructions || '').trim(),
      numberValue(req.body.points, 0),
      numberValue(req.body.sort_order, 0)
    ]
  );
  res.status(201).json({ sectionId: result.insertId });
}));

app.put('/api/admin/sections/:id', requireAdmin, asyncHandler(async (req, res) => {
  await query(
    `UPDATE sections SET title = ?, instructions = ?, points = ?, sort_order = ? WHERE id = ?`,
    [
      String(req.body.title || '').trim(),
      String(req.body.instructions || '').trim(),
      numberValue(req.body.points, 0),
      numberValue(req.body.sort_order, 0),
      req.params.id
    ]
  );
  res.json({ ok: true });
}));

app.delete('/api/admin/sections/:id', requireAdmin, asyncHandler(async (req, res) => {
  await query('DELETE FROM sections WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

app.post('/api/admin/sections/:sectionId/questions', requireAdmin, asyncHandler(async (req, res) => {
  const orderRows = await query(
    'SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_order FROM questions WHERE section_id = ?',
    [req.params.sectionId]
  );
  const sortOrder = req.body.sort_order === undefined || req.body.sort_order === null || req.body.sort_order === ''
    ? Number(orderRows[0].next_order || 10)
    : numberValue(req.body.sort_order, Number(orderRows[0].next_order || 10));

  const result = await query(
    `INSERT INTO questions (section_id, type, prompt, helper_text, image_url, config_json, points, answer_key, case_sensitive, required, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      req.params.sectionId,
      req.body.type || 'short_text',
      String(req.body.prompt || 'Soal baru').trim(),
      String(req.body.helper_text || '').trim(),
      String(req.body.image_url || '').trim(),
      stringifyConfig(req.body.config || null),
      numberValue(req.body.points, 1),
      String(req.body.answer_key || '').trim(),
      boolValue(req.body.case_sensitive),
      boolValue(req.body.required ?? true),
      sortOrder
    ]
  );
  res.status(201).json({ questionId: result.insertId });
}));

app.put('/api/admin/questions/:id', requireAdmin, asyncHandler(async (req, res) => {
  let configJson = null;
  try {
    configJson = stringifyConfig(req.body.config || null);
  } catch {
    res.status(422).json({ message: 'Config JSON tidak valid.' });
    return;
  }

  await query(
    `UPDATE questions
     SET type = ?, prompt = ?, helper_text = ?, image_url = ?, config_json = ?, points = ?,
         answer_key = ?, case_sensitive = ?, required = ?, sort_order = ?
     WHERE id = ?`,
    [
      req.body.type || 'short_text',
      String(req.body.prompt || '').trim(),
      String(req.body.helper_text || '').trim(),
      String(req.body.image_url || '').trim(),
      configJson,
      numberValue(req.body.points, 1),
      String(req.body.answer_key || '').trim(),
      boolValue(req.body.case_sensitive),
      boolValue(req.body.required),
      numberValue(req.body.sort_order, 0),
      req.params.id
    ]
  );
  res.json({ ok: true });
}));

app.delete('/api/admin/questions/:id', requireAdmin, asyncHandler(async (req, res) => {
  await query('DELETE FROM questions WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

app.post('/api/admin/questions/:questionId/options', requireAdmin, asyncHandler(async (req, res) => {
  const result = await query(
    `INSERT INTO question_options (question_id, label, value, is_correct, sort_order)
     VALUES (?, ?, ?, ?, ?)`,
    [
      req.params.questionId,
      String(req.body.label || 'Pilihan baru').trim(),
      String(req.body.value || '').trim(),
      boolValue(req.body.is_correct),
      numberValue(req.body.sort_order, 0)
    ]
  );
  res.status(201).json({ optionId: result.insertId });
}));

app.put('/api/admin/options/:id', requireAdmin, asyncHandler(async (req, res) => {
  await query(
    `UPDATE question_options SET label = ?, value = ?, is_correct = ?, sort_order = ? WHERE id = ?`,
    [
      String(req.body.label || '').trim(),
      String(req.body.value || '').trim(),
      boolValue(req.body.is_correct),
      numberValue(req.body.sort_order, 0),
      req.params.id
    ]
  );
  res.json({ ok: true });
}));

app.delete('/api/admin/options/:id', requireAdmin, asyncHandler(async (req, res) => {
  await query('DELETE FROM question_options WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

app.get('/api/admin/attempts', requireAdmin, asyncHandler(async (req, res) => {
  const params = [];
  const where = [];

  if (req.query.test_id) {
    where.push('a.test_id = ?');
    params.push(req.query.test_id);
  }

  if (req.query.status && ['in_progress', 'submitted'].includes(req.query.status)) {
    where.push('a.status = ?');
    params.push(req.query.status);
  }

  if (req.query.q) {
    where.push('(a.candidate_name LIKE ? OR a.candidate_phone LIKE ? OR t.title LIKE ?)');
    const keyword = `%${String(req.query.q).trim()}%`;
    params.push(keyword, keyword, keyword);
  }

  if (req.query.date_from && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date_from)) {
    where.push('DATE(a.started_at) >= ?');
    params.push(req.query.date_from);
  }

  if (req.query.date_to && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date_to)) {
    where.push('DATE(a.started_at) <= ?');
    params.push(req.query.date_to);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(req.query.limit || 100), 1), 200);
  const attempts = await query(
    `SELECT a.id, a.test_id, a.candidate_name, a.candidate_birth, a.position_name, a.status,
            a.candidate_phone, a.started_at, a.submitted_at, a.total_score, a.max_score, t.title AS test_title
     FROM attempts a
     JOIN tests t ON t.id = a.test_id
     ${whereSql}
     ORDER BY a.started_at DESC
     LIMIT ${limit}`,
    params
  );
  res.json({ attempts });
}));

app.get('/api/admin/attempts/:id', requireAdmin, asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT a.*, t.title AS test_title
     FROM attempts a
     JOIN tests t ON t.id = a.test_id
     WHERE a.id = ? LIMIT 1`,
    [req.params.id]
  );
  const attempt = rows[0];
  if (!attempt) {
    res.status(404).json({ message: 'Attempt tidak ditemukan.' });
    return;
  }

  const test = await loadTestById(attempt.test_id, { admin: true });
  const answers = await query(
    `SELECT an.*, qo.label AS selected_label
     FROM answers an
     LEFT JOIN question_options qo ON qo.id = an.selected_option_id
     WHERE an.attempt_id = ?`,
    [attempt.id]
  );
  res.json({ attempt, test, answers });
}));

app.delete('/api/admin/attempts/bulk', requireAdmin, asyncHandler(async (req, res) => {
  const ids = Array.isArray(req.body?.ids)
    ? [...new Set(req.body.ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))]
    : [];

  if (!ids.length) {
    res.status(422).json({ message: 'Pilih minimal satu hasil test untuk dihapus.' });
    return;
  }

  if (ids.length > 200) {
    res.status(422).json({ message: 'Maksimal hapus 200 hasil test dalam satu aksi.' });
    return;
  }

  const placeholders = ids.map(() => '?').join(',');
  const result = await query(`DELETE FROM attempts WHERE id IN (${placeholders})`, ids);
  res.json({ ok: true, deleted: Number(result.affectedRows || 0) });
}));

app.delete('/api/admin/attempts/:id', requireAdmin, asyncHandler(async (req, res) => {
  await query('DELETE FROM attempts WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

app.put('/api/admin/attempts/:attemptId/answers/:questionId/review', requireAdmin, asyncHandler(async (req, res) => {
  const attemptRows = await query('SELECT * FROM attempts WHERE id = ? LIMIT 1', [req.params.attemptId]);
  const attempt = attemptRows[0];
  if (!attempt) {
    res.status(404).json({ message: 'Attempt tidak ditemukan.' });
    return;
  }

  const questionRows = await query(
    `SELECT q.id, q.points, s.test_id
     FROM questions q
     JOIN sections s ON s.id = q.section_id
     WHERE q.id = ? LIMIT 1`,
    [req.params.questionId]
  );
  const question = questionRows[0];
  if (!question || question.test_id !== attempt.test_id) {
    res.status(404).json({ message: 'Soal tidak ditemukan untuk attempt ini.' });
    return;
  }

  const maxQuestionScore = Number(question.points || 0);
  const score = Math.max(0, Math.min(maxQuestionScore, numberValue(req.body.score, 0)));
  const isCorrect = req.body.is_correct === '' || req.body.is_correct === null || req.body.is_correct === undefined
    ? null
    : boolValue(req.body.is_correct);
  const note = String(req.body.correction_note || '').trim();

  await query(
    `INSERT INTO answers (attempt_id, question_id, answer_text, is_correct, score, correction_note, reviewed_at)
     VALUES (?, ?, '', ?, ?, ?, CURRENT_TIMESTAMP)
     ON DUPLICATE KEY UPDATE
       is_correct = VALUES(is_correct),
       score = VALUES(score),
       correction_note = VALUES(correction_note),
       reviewed_at = CURRENT_TIMESTAMP,
       updated_at = CURRENT_TIMESTAMP`,
    [attempt.id, question.id, isCorrect, score, note]
  );

  const total = await recalculateAttemptScore(attempt.id);
  res.json({ ok: true, total_score: total });
}));

app.get('/api/admin/attempts/:id/pdf', requireAdmin, asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT a.*, t.title AS test_title
     FROM attempts a
     JOIN tests t ON t.id = a.test_id
     WHERE a.id = ? LIMIT 1`,
    [req.params.id]
  );
  const attempt = rows[0];
  if (!attempt) {
    res.status(404).json({ message: 'Attempt tidak ditemukan.' });
    return;
  }

  const test = await loadTestById(attempt.test_id, { admin: true });
  const answers = await query(
    `SELECT an.*, qo.label AS selected_label
     FROM answers an
     LEFT JOIN question_options qo ON qo.id = an.selected_option_id
     WHERE an.attempt_id = ?`,
    [attempt.id]
  );
  const pdf = await createAttemptPdf(attempt, test, answers);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="hasil-test-${attempt.id}.pdf"`);
  res.send(pdf);
}));

app.use('/api', (req, res) => {
  res.status(404).json({ message: 'Endpoint tidak ditemukan.' });
});

app.get('/', (req, res) => {
  res.redirect('/client');
});

app.get('/client', (req, res) => {
  res.sendFile(path.join(publicDir, 'client.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(publicDir, 'admin.html'));
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/admin')) {
    res.sendFile(path.join(publicDir, 'admin.html'));
    return;
  }
  res.sendFile(path.join(publicDir, 'client.html'));
});

app.use((error, req, res, next) => {
  console.error(error);
  res.status(500).json({
    message: 'Terjadi kesalahan server.',
    detail: process.env.NODE_ENV === 'production' ? undefined : error.message
  });
});

async function ensureDefaultAdmin() {
  const rows = await query('SELECT COUNT(*) AS total FROM users');
  if (Number(rows[0].total) > 0) return;

  const name = process.env.ADMIN_NAME || 'Administrator';
  const email = (process.env.ADMIN_EMAIL || 'admin@test.local').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'admin123';
  await query(
    `INSERT INTO users (name, email, password_hash, role, is_active)
     VALUES (?, ?, ?, 'admin', 1)`,
    [name, email, await hashPassword(password)]
  );
  console.log(`Admin awal dibuat: ${email} / ${password}`);
}

async function start() {
  try {
    await ensureRuntimeMigrations();
    await ensureDefaultAdmin();
  } catch (error) {
    console.warn('Database belum siap. Jalankan npm run db:init lalu restart server.');
    console.warn(error.message);
  }

  const server = app.listen(port, () => {
    console.log(`Server jalan di http://localhost:${port}`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${port} sudah dipakai. Hentikan proses lama atau ganti PORT.`);
      process.exit(1);
    }
    throw err;
  });
}

start();
