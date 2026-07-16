const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
const APP_MODE = document.body.dataset.app || (location.pathname.startsWith('/admin') ? 'admin' : 'client');

const state = {
  user: null,
  publicTests: [],
  publicTestsLoaded: false,
  activeTest: null,
  activeTestSlug: null,
  attempt: null,
  answers: {},
  currentQuestion: 0,
  result: null,
  adminTests: [],
  adminTestsLoaded: false,
  adminAttempts: [],
  adminAttemptsLoaded: false,
  adminAttemptFilters: {
    status: 'all',
    testId: '',
    q: '',
    dateFrom: '',
    dateTo: ''
  },
  adminUsers: [],
  adminUsersLoaded: false,
  adminCurrent: null,
  adminAttemptDetail: null,
  timerRemaining: null,
  timerInterval: null,
  loading: new Set(),
  loadErrors: {},
  savedAnswers: new Map()
};

const questionTypes = [
  ['short_text', 'Jawaban singkat'],
  ['long_text', 'Uraian'],
  ['multiple_choice', 'Pilihan ganda'],
  ['color_swatch', 'Swatch warna'],
  ['image_text', 'Gambar + jawaban']
];

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function nl2br(value) {
  return escapeHtml(value).replace(/\n/g, '<br>');
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toastEl.hidden = true;
  }, 3200);
}

async function api(path, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...(options.headers || {})
  };
  const config = {
    method: options.method || 'GET',
    credentials: 'same-origin',
    headers
  };

  if (options.body !== undefined) {
    config.headers['Content-Type'] = 'application/json';
    config.body = JSON.stringify(options.body);
  }

  const response = await fetch(path, config);
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : {};
  if (!response.ok) {
    throw new Error(data.message || 'Request gagal.');
  }
  return data;
}

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);

  if (APP_MODE === 'admin') {
    if (parts[0] === 'tests' && parts[1]) return { name: 'admin-test', id: parts[1] };
    if (parts[0] === 'attempts' && parts[1]) return { name: 'admin-attempt', id: parts[1] };
    if (parts[0] === 'tests') return { name: 'admin-tests' };
    if (parts[0] === 'attempts') return { name: 'admin-attempts' };
    if (parts[0] === 'users') return { name: 'admin-users' };
    if (parts[0] === 'admin' && parts[1] === 'tests' && parts[2]) return { name: 'admin-test', id: parts[2] };
    if (parts[0] === 'admin' && parts[1] === 'attempts' && parts[2]) return { name: 'admin-attempt', id: parts[2] };
    return { name: 'admin' };
  }

  if (parts[0] === 'test' && parts[1]) return { name: 'test', slug: parts[1] };
  if (parts[0] === 'attempt' && parts[1]) return { name: 'attempt', id: parts[1] };
  return { name: 'home' };
}

function shell(content, active) {
  const loggedIn = state.user
    ? `<span class="pill ok">${escapeHtml(state.user.name)}</span><button class="btn small ghost" data-action="logout">Logout</button>`
    : '';
  const brandHref = APP_MODE === 'admin' ? '/admin' : '/client';
  const navLinks = APP_MODE === 'admin'
    ? `
          <a class="nav-link ${active === 'client' ? 'active' : ''}" href="/client">Client</a>
          <a class="nav-link ${active === 'admin' ? 'active' : ''}" href="/admin">Admin</a>
          ${loggedIn}
        `
    : '';

  return `
    <div class="shell">
      <header class="topbar">
        <a class="brand" href="${brandHref}">
          <img class="brand-logo" src="/assets/logo.png" alt="PT. Trikela Otoelektrindo Perkasa">
        </a>
        ${navLinks ? `<nav class="nav">${navLinks}</nav>` : ''}
      </header>
      <main class="main">
        <div class="fade-in">${content}</div>
      </main>
    </div>
  `;
}

function loading(label = 'Memuat data...') {
  return `<div class="panel pad loading">${escapeHtml(label)}</div>`;
}

function setLoadError(key, error) {
  state.loadErrors[key] = error?.message || 'Terjadi kesalahan server.';
}

function clearLoadError(key) {
  delete state.loadErrors[key];
}

function hasLoadError(key) {
  return Boolean(state.loadErrors[key]);
}

function errorPanel(key, title = 'Data gagal dimuat') {
  return `
    <div class="panel pad load-error">
      <div>
        <h2 class="section-title">${escapeHtml(title)}</h2>
        <p class="subtle">${escapeHtml(state.loadErrors[key] || 'Terjadi kesalahan server.')}</p>
      </div>
      <button class="btn primary" data-action="retry-load" data-load-key="${escapeHtml(key)}" type="button">Coba lagi</button>
    </div>
  `;
}

function formatDate(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(value));
}

function formatDateOnly(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium'
  }).format(new Date(value));
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

function formatStatus(value) {
  const status = String(value || '').toLowerCase();
  if (status === 'in_progress') return 'MENGERJAKAN';
  if (status === 'submitted') return 'DIKUMPULKAN';
  return String(value || '-').toUpperCase();
}

function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) return '';
  const safe = Math.max(0, Number(seconds || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function stopTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
}

function updateTimer() {
  if (!state.attempt || !state.activeTest?.duration_minutes || state.attempt.status === 'submitted') {
    state.timerRemaining = null;
    stopTimer();
    return;
  }

  const startedAt = new Date(state.attempt.started_at).getTime();
  const durationMs = Number(state.activeTest.duration_minutes) * 60 * 1000;
  const remaining = Math.max(0, Math.ceil((startedAt + durationMs - Date.now()) / 1000));
  state.timerRemaining = remaining;

  const timerEl = document.querySelector('[data-timer]');
  if (timerEl) {
    timerEl.textContent = formatDuration(remaining);
    timerEl.classList.toggle('danger', remaining <= 60);
  }

  if (remaining <= 0) {
    stopTimer();
    autoSubmitAttempt();
  }
}

function startTimer() {
  stopTimer();
  updateTimer();
  if (state.attempt && state.activeTest?.duration_minutes && state.attempt.status !== 'submitted') {
    state.timerInterval = setInterval(updateTimer, 1000);
  }
}

function questionCount(test) {
  return (test.sections || []).reduce((total, section) => total + (section.questions || []).length, 0);
}

function flattenQuestions(test) {
  const rows = [];
  (test?.sections || []).forEach((section) => {
    (section.questions || []).forEach((question) => {
      rows.push({ section, question, number: rows.length + 1 });
    });
  });
  return rows;
}

function cleanQuestionPrompt(prompt) {
  return String(prompt || '').replace(/^\s*\d+\s*[\.)-]\s*/, '').trim();
}

function isAnswered(answer) {
  return Boolean(answer && (answer.selectedOptionId || String(answer.answerText || '').trim()));
}

function selectedAttemptIds() {
  return [...document.querySelectorAll('[data-attempt-check]:checked')]
    .map((input) => Number(input.value))
    .filter((id) => Number.isInteger(id) && id > 0);
}

function updateAttemptBulkState() {
  const checks = [...document.querySelectorAll('[data-attempt-check]')];
  const selected = selectedAttemptIds();
  const deleteButton = document.querySelector('[data-action="delete-selected-attempts"]');
  const countLabel = document.querySelector('[data-selected-attempt-count]');
  const selectAll = document.querySelector('[data-action="toggle-attempt-selection"]');

  if (deleteButton) {
    deleteButton.disabled = selected.length === 0;
    deleteButton.textContent = selected.length ? `Hapus terpilih (${selected.length})` : 'Hapus terpilih';
  }
  if (countLabel) {
    countLabel.textContent = selected.length
      ? `${selected.length} hasil dipilih`
      : 'Pilih hasil yang ingin dihapus.';
  }
  if (selectAll) {
    selectAll.checked = checks.length > 0 && selected.length === checks.length;
    selectAll.indeterminate = selected.length > 0 && selected.length < checks.length;
  }
}

function attemptTokenKey(id) {
  return `soal-test-attempt-${id}`;
}

function attemptDraftKey(id) {
  return `soal-test-draft-${id}`;
}

function normalizeAnswerPayload(answer = {}) {
  return {
    answerText: answer.answerText || '',
    selectedOptionId: answer.selectedOptionId || null
  };
}

function readAttemptDraft(id) {
  try {
    const draft = JSON.parse(localStorage.getItem(attemptDraftKey(id)) || '{}');
    return draft && typeof draft.answers === 'object' ? draft.answers : {};
  } catch {
    return {};
  }
}

function writeAttemptDraft() {
  if (!state.attempt?.id || state.attempt.status === 'submitted') return;
  const answers = {};
  Object.entries(state.answers).forEach(([questionId, answer]) => {
    answers[questionId] = normalizeAnswerPayload(answer);
  });
  localStorage.setItem(attemptDraftKey(state.attempt.id), JSON.stringify({
    savedAt: new Date().toISOString(),
    answers
  }));
}

function clearAttemptDraft(id) {
  if (id) localStorage.removeItem(attemptDraftKey(id));
}

function attemptHeaders() {
  return state.attempt?.token ? { Authorization: `Bearer ${state.attempt.token}` } : {};
}

async function loadMe() {
  try {
    const data = await api('/api/auth/me');
    state.user = data.user;
  } catch {
    state.user = null;
  }
}

async function loadPublicTests(force = false) {
  const key = 'public-tests';
  if (!force && (state.publicTestsLoaded || hasLoadError(key))) return;
  if (state.loading.has(key)) return;
  state.loading.add(key);
  clearLoadError(key);
  try {
    const data = await api('/api/tests');
    state.publicTests = data.tests;
    state.publicTestsLoaded = true;
  } catch (error) {
    setLoadError(key, error);
    showToast(error.message);
  } finally {
    state.loading.delete(key);
    render();
  }
}

async function loadClientTest(slug, force = false) {
  const key = `test-${slug}`;
  if (!force && (state.activeTestSlug === slug && state.activeTest)) return;
  if (!force && hasLoadError(key)) return;
  if (state.loading.has(key)) return;
  state.loading.add(key);
  clearLoadError(key);
  try {
    const data = await api(`/api/tests/${slug}`);
    state.activeTest = data.test;
    state.activeTestSlug = slug;
    state.currentQuestion = 0;
  } catch (error) {
    state.activeTest = null;
    setLoadError(key, error);
    showToast(error.message);
  } finally {
    state.loading.delete(key);
    render();
  }
}

async function loadAttempt(id, force = false) {
  const key = `attempt-${id}`;
  if (!force && (state.attempt?.id === Number(id) && state.activeTest)) return;
  if (!force && hasLoadError(key)) return;
  if (state.loading.has(key)) return;
  const token = localStorage.getItem(attemptTokenKey(id));
  if (!token) {
    state.attempt = null;
    state.activeTest = null;
    return;
  }

  state.loading.add(key);
  clearLoadError(key);
  try {
    const data = await api(`/api/attempts/${id}`, { headers: { Authorization: `Bearer ${token}` } });
    state.attempt = { ...data.attempt, token };
    state.activeTest = data.test;
    state.activeTestSlug = data.test.slug;
    state.answers = {};
    state.savedAnswers = new Map();
    (data.answers || []).forEach((answer) => {
      const value = {
        selectedOptionId: answer.selected_option_id,
        answerText: answer.answer_text || ''
      };
      state.answers[answer.question_id] = value;
      state.savedAnswers.set(Number(answer.question_id), JSON.stringify({
        answerText: value.answerText || '',
        selectedOptionId: value.selectedOptionId || null
      }));
    });
    if (state.attempt.status === 'submitted') {
      clearAttemptDraft(id);
    } else {
      const draftAnswers = readAttemptDraft(id);
      Object.entries(draftAnswers).forEach(([questionId, answer]) => {
        state.answers[questionId] = normalizeAnswerPayload(answer);
      });
    }
    state.currentQuestion = 0;
    state.result = null;
    startTimer();
  } catch (error) {
    setLoadError(key, error);
    showToast(error.message);
  } finally {
    state.loading.delete(key);
    render();
  }
}

async function loadAdminTests(force = false) {
  const key = 'admin-tests';
  if (!state.user) return;
  if (!force && (state.adminTestsLoaded || hasLoadError(key))) return;
  if (state.loading.has(key)) return;
  state.loading.add(key);
  clearLoadError(key);
  try {
    const data = await api('/api/admin/tests');
    state.adminTests = data.tests;
    state.adminTestsLoaded = true;
  } catch (error) {
    setLoadError(key, error);
    showToast(error.message);
  } finally {
    state.loading.delete(key);
    render();
  }
}

async function loadAdminAttempts(force = false) {
  const key = 'admin-attempts';
  if (!state.user) return;
  if (!force && (state.adminAttemptsLoaded || hasLoadError(key))) return;
  if (state.loading.has(key)) return;
  state.loading.add(key);
  clearLoadError(key);
  try {
    const filters = state.adminAttemptFilters;
    const params = new URLSearchParams();
    if (filters.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters.testId) params.set('test_id', filters.testId);
    if (filters.q) params.set('q', filters.q);
    if (filters.dateFrom) params.set('date_from', filters.dateFrom);
    if (filters.dateTo) params.set('date_to', filters.dateTo);
    const qs = params.toString();
    const data = await api(`/api/admin/attempts${qs ? `?${qs}` : ''}`);
    state.adminAttempts = data.attempts;
    state.adminAttemptsLoaded = true;
  } catch (error) {
    setLoadError(key, error);
    showToast(error.message);
  } finally {
    state.loading.delete(key);
    render();
  }
}

async function loadAdminUsers(force = false) {
  const key = 'admin-users';
  if (!state.user) return;
  if (!force && (state.adminUsersLoaded || hasLoadError(key))) return;
  if (state.loading.has(key)) return;
  state.loading.add(key);
  clearLoadError(key);
  try {
    const data = await api('/api/admin/users');
    state.adminUsers = data.users;
    state.adminUsersLoaded = true;
  } catch (error) {
    setLoadError(key, error);
    showToast(error.message);
  } finally {
    state.loading.delete(key);
    render();
  }
}

async function loadAdminTest(id, force = false) {
  const key = `admin-test-${id}`;
  if (!state.user) return;
  if (!force && state.adminCurrent?.id === Number(id)) return;
  if (!force && hasLoadError(key)) return;
  if (state.loading.has(key)) return;
  state.loading.add(key);
  clearLoadError(key);
  try {
    const data = await api(`/api/admin/tests/${id}`);
    state.adminCurrent = data.test;
  } catch (error) {
    state.adminCurrent = null;
    setLoadError(key, error);
    showToast(error.message);
  } finally {
    state.loading.delete(key);
    render();
  }
}

async function loadAdminAttemptDetail(id, force = false) {
  const key = `admin-attempt-${id}`;
  if (!state.user) return;
  if (!force && state.adminAttemptDetail?.attempt?.id === Number(id)) return;
  if (!force && hasLoadError(key)) return;
  if (state.loading.has(key)) return;
  state.loading.add(key);
  clearLoadError(key);
  try {
    state.adminAttemptDetail = await api(`/api/admin/attempts/${id}`);
  } catch (error) {
    state.adminAttemptDetail = null;
    setLoadError(key, error);
    showToast(error.message);
  } finally {
    state.loading.delete(key);
    render();
  }
}

async function retryLoad(key) {
  clearLoadError(key);

  if (key === 'public-tests') {
    state.publicTestsLoaded = false;
    await loadPublicTests(true);
    return;
  }

  if (key.startsWith('test-')) {
    const slug = key.slice('test-'.length);
    state.activeTest = null;
    state.activeTestSlug = null;
    await loadClientTest(slug, true);
    return;
  }

  if (key.startsWith('attempt-')) {
    const id = key.slice('attempt-'.length);
    state.attempt = null;
    state.activeTest = null;
    await loadAttempt(id, true);
    return;
  }

  if (key === 'admin-tests') {
    state.adminTestsLoaded = false;
    await loadAdminTests(true);
    return;
  }

  if (key === 'admin-attempts') {
    state.adminAttemptsLoaded = false;
    await loadAdminAttempts(true);
    return;
  }

  if (key === 'admin-users') {
    state.adminUsersLoaded = false;
    await loadAdminUsers(true);
    return;
  }

  if (key.startsWith('admin-test-')) {
    const id = key.slice('admin-test-'.length);
    state.adminCurrent = null;
    await loadAdminTest(id, true);
    return;
  }

  if (key.startsWith('admin-attempt-')) {
    const id = key.slice('admin-attempt-'.length);
    state.adminAttemptDetail = null;
    await loadAdminAttemptDetail(id, true);
  }
}

function homePage() {
  const key = 'public-tests';
  loadPublicTests();
  const loadError = hasLoadError(key);
  const cards = state.publicTestsLoaded
    ? state.publicTests.map((test) => `
        <article class="test-card client-test-card">
          <div class="test-card-main">
            <h3>${escapeHtml(test.title)}</h3>
            <p class="subtle">${escapeHtml(test.description || 'Test aktif untuk kandidat.')}</p>
            <div class="test-card-meta">
              <span>${Number(test.question_count || 0)} soal</span>
              <span>${test.duration_minutes ? `${test.duration_minutes} menit` : 'Tanpa timer'}</span>
            </div>
          </div>
          <a class="btn primary" href="#/test/${escapeHtml(test.slug)}">Mulai test</a>
        </article>
      `).join('')
    : loadError
      ? errorPanel(key, 'Daftar test gagal dimuat')
      : loading('Memuat daftar test...');

  return `
    <section class="client-page">
      <div class="client-head">
        <div>
          <h1 class="page-title">Test Online</h1>
          <p class="subtle">Pilih test yang tersedia untuk memulai pengerjaan.</p>
        </div>
        <span class="client-head-badge">${state.publicTestsLoaded ? `${state.publicTests.length} test aktif` : 'Memuat'}</span>
      </div>
      <div class="test-list-head">
        <h2>Daftar test</h2>
        <span>${state.publicTestsLoaded ? `${state.publicTests.length} tersedia` : 'Memuat data'}</span>
      </div>
      <div class="test-grid">
        ${state.publicTestsLoaded && !state.publicTests.length ? '<div class="empty">Belum ada test aktif.</div>' : cards}
      </div>
    </section>
  `;
}

function startTestPage(slug) {
  const key = `test-${slug}`;
  loadClientTest(slug);
  if (hasLoadError(key)) return errorPanel(key, 'Test gagal dimuat');
  if (!state.activeTest || state.activeTest.slug !== slug) return loading();

  const test = state.activeTest;

  return `
    <section class="start-page">
      <div class="start-head">
        <div>
          <h1 class="page-title">${escapeHtml(test.title)}</h1>
          ${test.description ? `<p class="subtle">${escapeHtml(test.description)}</p>` : ''}
        </div>
        <div class="start-meta">
          <div>
            <span>Soal</span>
            <strong>${questionCount(test)}</strong>
          </div>
          <div>
            <span>Durasi</span>
            <strong>${test.duration_minutes ? `${test.duration_minutes} menit` : '-'}</strong>
          </div>
        </div>
      </div>
      <form class="panel pad start-form" data-form="start-test" data-slug="${escapeHtml(slug)}">
        <div class="form-head">
          <h2 class="section-title">Identitas kandidat</h2>
          <a class="btn small" href="/client">Kembali</a>
        </div>
        <div class="form-grid">
          <div class="field full">
            <label>NAMA</label>
            <input class="input" name="candidateName" required autocomplete="name">
          </div>
          <div class="field">
            <label>TANGGAL LAHIR</label>
            <input class="input" name="candidateBirth" type="date" required>
          </div>
          <div class="field">
            <label>BAGIAN YANG DILAMAR</label>
            <input class="input" name="positionName" placeholder="Contoh: Produksi">
          </div>
          <div class="field full">
            <label>NOMOR WHATSAPP</label>
            <input class="input" name="candidatePhone" required inputmode="tel" autocomplete="tel" placeholder="08xxxxxxxxxx">
          </div>
        </div>
        <div class="token-section">
          <div>
            <label>TOKEN TEST</label>
            <p class="subtle">6 digit dari admin</p>
          </div>
          <input class="input token-input" name="accessCode" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="000000">
        </div>
        <button class="btn primary start-submit" type="submit">Mulai mengerjakan</button>
      </form>
    </section>
  `;
}

function renderSwatch(config) {
  const colors = Array.isArray(config?.colors) && config.colors.length ? config.colors : ['#ffffff'];
  const safeColors = colors.map((color) => /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#ffffff');
  let background = safeColors[0];
  if (safeColors.length > 1) {
    const axis = config?.layout === 'stacked' ? '180deg' : '90deg';
    const size = 100 / safeColors.length;
    const stops = safeColors.map((color, index) => `${color} ${index * size}% ${(index + 1) * size}%`).join(', ');
    background = `linear-gradient(${axis}, ${stops})`;
  }
  return `<div class="question-media"><div class="swatch" style="background: ${background}"></div></div>`;
}

function renderQuestionInput(question, disabled = false) {
  const answer = state.answers[question.id] || {};

  if (question.type === 'multiple_choice') {
    return `
      <div class="choice-list">
        ${(question.options || []).map((option) => `
          <label class="choice">
            <input
              type="radio"
              name="answer-${question.id}"
              value="${option.id}"
              data-answer-question="${question.id}"
              data-answer-type="option"
              ${Number(answer.selectedOptionId) === Number(option.id) ? 'checked' : ''}
              ${disabled ? 'disabled' : ''}
            >
            <span>${escapeHtml(option.label)}</span>
          </label>
        `).join('')}
      </div>
    `;
  }

  const media = question.type === 'image_text' && question.image_url
    ? `<div class="question-media"><img src="${escapeHtml(question.image_url)}" alt="Gambar soal"></div>`
    : question.type === 'color_swatch'
      ? renderSwatch(question.config || {})
      : '';

  const input = question.type === 'long_text'
    ? `<textarea class="textarea" data-answer-question="${question.id}" data-answer-type="text" placeholder="Tulis jawaban" ${disabled ? 'disabled' : ''}>${escapeHtml(answer.answerText || '')}</textarea>`
    : `<input class="input" data-answer-question="${question.id}" data-answer-type="text" value="${escapeHtml(answer.answerText || '')}" placeholder="Tulis jawaban" ${disabled ? 'disabled' : ''}>`;

  return `${media}<div class="field"><label>Jawaban</label>${input}</div>`;
}

function attemptPage(id) {
  const key = `attempt-${id}`;
  loadAttempt(id);
  if (state.loading.has(key)) return loading('Memuat pengerjaan...');
  if (hasLoadError(key)) return errorPanel(key, 'Pengerjaan gagal dimuat');
  if (!state.attempt || !state.activeTest) {
    return `
      <div class="panel pad">
        <h1 class="section-title">Attempt tidak bisa dibuka</h1>
        <p class="subtle">Token pengerjaan tidak ditemukan di browser ini. Mulai test baru dari halaman client.</p>
        <div class="divider"></div>
        <a class="btn primary" href="#/">Kembali</a>
      </div>
    `;
  }

  const rows = flattenQuestions(state.activeTest);
  if (!rows.length) return '<div class="empty">Test ini belum memiliki soal.</div>';

  state.currentQuestion = Math.max(0, Math.min(state.currentQuestion, rows.length - 1));
  const item = rows[state.currentQuestion];
  const answer = state.answers[item.question.id] || {};
  const submitted = state.attempt.status === 'submitted' || state.result;
  const isLastQuestion = state.currentQuestion === rows.length - 1;
  const answeredTotal = rows.filter((row) => isAnswered(state.answers[row.question.id])).length;
  const progress = rows.length ? Math.round((answeredTotal / rows.length) * 100) : 0;

  if (submitted) {
    return `
      <section class="submit-done">
        <div class="panel pad submit-card">
          <span class="pill ok">DIKUMPULKAN</span>
          <h1 class="page-title">Test sudah dikumpulkan</h1>
          <p class="subtle">Terima kasih. Jawaban Anda sudah tersimpan dan akan diperiksa oleh admin.</p>
          <div class="divider"></div>
          <div class="summary-grid">
            <div>
              <span class="field-label">Nama</span>
              <strong>${escapeHtml(state.attempt.candidate_name || '-')}</strong>
            </div>
            <div>
              <span class="field-label">Test</span>
              <strong>${escapeHtml(state.activeTest.title)}</strong>
            </div>
            <div>
              <span class="field-label">Tanggal test</span>
              <strong>${formatDateOnly(state.attempt.started_at)}</strong>
            </div>
            <div>
              <span class="field-label">Jawaban terisi</span>
              <strong>${answeredTotal} / ${rows.length}</strong>
            </div>
          </div>
          <div class="divider"></div>
          <a class="btn primary" href="/client">Kembali ke daftar test</a>
        </div>
      </section>
    `;
  }

  const nav = rows.map((row, index) => {
    const answered = isAnswered(state.answers[row.question.id]) ? 'answered' : '';
    const current = index === state.currentQuestion ? 'current' : '';
    return `<button class="question-dot ${answered} ${current}" data-action="goto-question" data-index="${index}" type="button">${row.number}</button>`;
  }).join('');

  const timer = state.activeTest.duration_minutes && !submitted
    ? `<span class="timer-chip">Sisa waktu <strong data-timer>${formatDuration(state.timerRemaining)}</strong></span>`
    : '';

  return `
    <section class="exam-page">
      <header class="exam-top">
        <div>
          <h1>${escapeHtml(state.activeTest.title)}</h1>
          <p class="subtle">${escapeHtml(state.attempt.candidate_name || '')}</p>
        </div>
        <div class="exam-status">
          <span>Soal ${item.number} / ${rows.length}</span>
          <span>${answeredTotal} terjawab</span>
          ${timer}
        </div>
        <div class="progress-track"><span style="width: ${progress}%"></span></div>
      </header>
      <section class="runner exam-runner">
        <aside class="question-nav exam-nav">
          <div class="question-nav-head">
            <strong>Navigasi soal</strong>
            <span>Ketuk nomor untuk pindah soal.</span>
          </div>
          <div class="question-list">${nav}</div>
          <div class="exam-nav-foot">
            <span>${answeredTotal}/${rows.length} terjawab</span>
            <span><i class="legend current"></i> Aktif</span>
            <span><i class="legend answered"></i> Terjawab</span>
          </div>
        </aside>
        <section class="question-body exam-question">
          <div class="question-context">
            <span class="context-title">${escapeHtml(item.section.title)}</span>
            <span class="context-score">Soal ${item.number} dari ${rows.length}</span>
            <span class="context-score">Bobot ${formatNumber(item.question.points)}</span>
          </div>
          <p class="prompt">${nl2br(cleanQuestionPrompt(item.question.prompt))}</p>
          ${item.question.helper_text ? `<p class="subtle">${nl2br(item.question.helper_text)}</p>` : ''}
          ${renderQuestionInput(item.question, submitted)}
          <div class="actions exam-actions">
            <button class="btn" data-action="prev-question" type="button" ${state.currentQuestion === 0 ? 'disabled' : ''}>Sebelumnya</button>
            <button class="btn" data-action="next-question" type="button" ${state.currentQuestion === rows.length - 1 ? 'disabled' : ''}>Berikutnya</button>
            ${isLastQuestion ? `<button class="btn primary" data-action="submit-attempt" type="button" ${submitted ? 'disabled' : ''}>Kumpulkan</button>` : ''}
          </div>
        </section>
      </section>
    </section>
  `;
}

function loginPage() {
  return `
    <section class="grid two">
      <div class="panel pad">
        <h1 class="page-title">Admin</h1>
        <p class="subtle">Masuk untuk mengatur test, section, soal, kunci jawaban, bobot, dan melihat hasil pengerjaan.</p>
      </div>
      <form class="panel pad" data-form="login">
        <h2 class="section-title">Login admin</h2>
        <div class="divider"></div>
        <div class="field">
          <label>Email</label>
          <input class="input" name="email" type="email" autocomplete="username" required>
        </div>
        <div class="field">
          <label>Password</label>
          <input class="input" name="password" type="password" autocomplete="current-password" required>
        </div>
        <div class="divider"></div>
        <button class="btn primary" type="submit">Masuk</button>
      </form>
    </section>
  `;
}

function adminMenuIcon(name) {
  const icons = {
    dashboard: '<rect x="3" y="3" width="7" height="8" rx="1.5"></rect><rect x="14" y="3" width="7" height="5" rx="1.5"></rect><rect x="14" y="12" width="7" height="9" rx="1.5"></rect><rect x="3" y="15" width="7" height="6" rx="1.5"></rect>',
    tests: '<path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z"></path><path d="M14 2v5h5"></path><path d="M8 13h8"></path><path d="M8 17h6"></path>',
    attempts: '<path d="M9 5h6"></path><path d="M9 9h6"></path><path d="M9 13h4"></path><path d="M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"></path><path d="m15 17 2 2 4-4"></path>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"></path><circle cx="9.5" cy="7" r="4"></circle><path d="M19 8v6"></path><path d="M22 11h-6"></path>'
  };
  return `
    <svg class="admin-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      ${icons[name] || icons.dashboard}
    </svg>
  `;
}

function adminFrame(content, active) {
  const items = [
    ['#/', 'dashboard', 'dashboard', 'Dashboard', 'Ringkasan'],
    ['#/tests', 'tests', 'tests', 'Test', 'Soal & token'],
    ['#/attempts', 'attempts', 'attempts', 'Pengumpulan', 'Hasil test'],
    ['#/users', 'users', 'users', 'Admin', 'Akun pengguna']
  ];

  const menu = items.map(([href, key, icon, label, desc]) => `
    <a class="admin-menu-item ${active === key ? 'active' : ''}" href="${href}" ${active === key ? 'aria-current="page"' : ''}>
      <span class="admin-menu-icon">${adminMenuIcon(icon)}</span>
      <span class="admin-menu-copy">
        <strong>${label}</strong>
        <small>${desc}</small>
      </span>
    </a>
  `).join('');

  return `
    <section class="admin-shell">
      <aside class="admin-menu panel">
        <div class="admin-menu-head">
          <span class="pill ok">ADMIN</span>
          <div>
            <strong>${escapeHtml(state.user?.name || 'Administrator')}</strong>
            <small>Panel administrator</small>
          </div>
        </div>
        <nav aria-label="Menu admin">${menu}</nav>
      </aside>
      <section class="admin-content">${content}</section>
    </section>
  `;
}

function adminDashboard() {
  loadAdminTests();
  loadAdminAttempts();
  loadAdminUsers();

  if (hasLoadError('admin-tests')) return errorPanel('admin-tests', 'Admin gagal dimuat');
  if (hasLoadError('admin-attempts')) return errorPanel('admin-attempts', 'Admin gagal dimuat');
  if (hasLoadError('admin-users')) return errorPanel('admin-users', 'Admin gagal dimuat');
  if (!state.adminTestsLoaded) return loading('Memuat admin...');

  const testList = state.adminTests.map((test) => `
    <article class="list-item admin-test-item">
      <div>
        <strong>${escapeHtml(test.title)}</strong>
        <p class="subtle">${escapeHtml(test.slug)} · ${Number(test.question_count || 0)} soal · ${Number(test.attempt_count || 0)} attempt</p>
      </div>
      <div class="actions">
        <span class="pill ${test.is_active ? 'ok' : ''}">${test.is_active ? 'Aktif' : 'Nonaktif'}</span>
        <span class="token-badge">${escapeHtml(test.access_code || '------')}</span>
        <button class="btn small" data-action="refresh-token" data-id="${test.id}" type="button">Refresh token</button>
        <a class="btn small" href="#/tests/${test.id}">Edit</a>
        <button class="btn small danger" data-action="delete-test" data-id="${test.id}" type="button">Hapus</button>
      </div>
    </article>
  `).join('');

  const users = state.adminUsers.slice(0, 5).map((user) => `
    <div class="list-item">
      <strong>${escapeHtml(user.name)}</strong>
      <span class="subtle">${escapeHtml(user.email)}</span>
    </div>
  `).join('');

  const filters = state.adminAttemptFilters;
  const statusTabs = [
    ['all', 'SEMUA'],
    ['in_progress', 'MENGERJAKAN'],
    ['submitted', 'DIKUMPULKAN']
  ].map(([value, label]) => `
    <button class="tab-btn ${filters.status === value ? 'active' : ''}" data-action="attempt-status-tab" data-status="${value}" type="button">${label}</button>
  `).join('');
  const testOptions = state.adminTests.map((test) => `
    <option value="${test.id}" ${String(filters.testId) === String(test.id) ? 'selected' : ''}>${escapeHtml(test.title)}</option>
  `).join('');
  const attempts = state.adminAttempts.map((attempt) => `
    <tr>
      <td>${escapeHtml(attempt.candidate_name)}</td>
      <td>${escapeHtml(attempt.test_title)}</td>
      <td>${formatDate(attempt.started_at)}</td>
      <td>${escapeHtml(formatStatus(attempt.status))}</td>
      <td>${formatNumber(attempt.total_score)} / ${formatNumber(attempt.max_score)}</td>
      <td>${escapeHtml(attempt.candidate_phone || '-')}</td>
      <td>
        <div class="row-actions">
          <a class="btn small" href="#/attempts/${attempt.id}">Detail</a>
          <button class="btn small danger" data-action="delete-attempt" data-id="${attempt.id}" type="button">Hapus</button>
        </div>
      </td>
    </tr>
  `).join('');

  return `
    <section class="admin-layout">
      <aside class="side-stack">
        <form class="panel pad" data-form="admin-new-test">
          <h2 class="section-title">Buat Soal Test Baru</h2>
          <div class="divider"></div>
          <div class="field">
            <label>Judul</label>
            <input class="input" name="title" required placeholder="Nama test">
          </div>
          <div class="field">
            <label>Durasi menit</label>
            <input class="input" name="duration_minutes" type="number" min="0" placeholder="Opsional">
          </div>
          <label class="choice">
            <input name="is_active" type="checkbox" checked>
            <span>Aktif</span>
          </label>
          <button class="btn primary" type="submit">Buat</button>
        </form>
        <form class="panel pad" data-form="admin-new-user">
          <h2 class="section-title">Tambah admin</h2>
          <div class="divider"></div>
          <div class="field">
            <label>Nama</label>
            <input class="input" name="name" required>
          </div>
          <div class="field">
            <label>Email</label>
            <input class="input" name="email" type="email" required>
          </div>
          <div class="field">
            <label>Password</label>
            <input class="input" name="password" type="password" minlength="6" required>
          </div>
          <button class="btn primary" type="submit">Tambah</button>
          <div class="divider"></div>
          <div class="list compact">${users || '<p class="subtle">Memuat admin...</p>'}</div>
        </form>
      </aside>
      <div class="panel pad">
        <div class="actions end">
          <button class="btn small" data-action="refresh-admin" type="button">Refresh</button>
        </div>
        <h1 class="section-title">Daftar test</h1>
        <div class="divider"></div>
        <div class="list">${testList || '<div class="empty">Belum ada test.</div>'}</div>
      </div>
    </section>
    <section class="panel pad" style="margin-top: 18px;">
      <div class="section-head">
        <div>
          <h2 class="section-title">Data pengumpulan</h2>
          <p class="subtle">Gunakan filter agar pengerjaan lama tidak bercampur dengan data test baru.</p>
        </div>
        <button class="btn small" data-action="refresh-attempts" type="button">Refresh</button>
      </div>
      <div class="divider"></div>
      <div class="tabs">${statusTabs}</div>
      <form class="filters" data-form="admin-attempt-filter">
        <div class="field">
          <label>Kandidat / WhatsApp</label>
          <input class="input" name="q" value="${escapeHtml(filters.q)}" placeholder="Cari nama, nomor, atau test">
        </div>
        <div class="field">
          <label>Test</label>
          <select class="select" name="testId">
            <option value="">Semua test</option>
            ${testOptions}
          </select>
        </div>
        <div class="field">
          <label>Dari tanggal</label>
          <input class="input" name="dateFrom" type="date" value="${escapeHtml(filters.dateFrom)}">
        </div>
        <div class="field">
          <label>Sampai tanggal</label>
          <input class="input" name="dateTo" type="date" value="${escapeHtml(filters.dateTo)}">
        </div>
        <div class="filter-actions">
          <button class="btn primary" type="submit">Terapkan</button>
          <button class="btn" data-action="reset-attempt-filters" type="button">Reset</button>
        </div>
      </form>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Kandidat</th><th>Test</th><th>Tanggal test</th><th>Status</th><th>Nilai</th><th>WhatsApp</th><th></th></tr></thead>
          <tbody>${attempts || '<tr><td colspan="7">Belum ada data sesuai filter.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  `;
}

function adminHomePage() {
  loadAdminTests();
  loadAdminAttempts();

  if (hasLoadError('admin-tests')) return errorPanel('admin-tests', 'Dashboard gagal dimuat');
  if (hasLoadError('admin-attempts')) return errorPanel('admin-attempts', 'Dashboard gagal dimuat');
  if (!state.adminTestsLoaded || !state.adminAttemptsLoaded) return loading('Memuat dashboard...');

  const totalTests = state.adminTests.length;
  const activeTests = state.adminTests.filter((test) => test.is_active).length;
  const submitted = state.adminAttempts.filter((attempt) => attempt.status === 'submitted').length;
  const inProgress = state.adminAttempts.filter((attempt) => attempt.status === 'in_progress').length;
  const latest = state.adminAttempts.slice(0, 6).map((attempt) => `
    <tr>
      <td>${escapeHtml(attempt.candidate_name)}</td>
      <td>${escapeHtml(attempt.test_title)}</td>
      <td>${formatDate(attempt.started_at)}</td>
      <td>${escapeHtml(formatStatus(attempt.status))}</td>
      <td><a class="btn small" href="#/attempts/${attempt.id}">Detail</a></td>
    </tr>
  `).join('');

  return `
    <div class="page-head">
      <div>
        <h1 class="section-title">Dashboard</h1>
        <p class="subtle">Ringkasan aktivitas test calon karyawan.</p>
      </div>
      <button class="btn small" data-action="refresh-admin" type="button">Refresh</button>
    </div>
    <section class="stat-grid">
      <div class="stat-card panel pad"><span>Total test</span><strong>${totalTests}</strong></div>
      <div class="stat-card panel pad"><span>Test aktif</span><strong>${activeTests}</strong></div>
      <div class="stat-card panel pad"><span>Mengerjakan</span><strong>${inProgress}</strong></div>
      <div class="stat-card panel pad"><span>Dikumpulkan</span><strong>${submitted}</strong></div>
    </section>
    <section class="panel pad">
      <div class="section-head">
        <div>
          <h2 class="section-title">Pengumpulan terbaru</h2>
          <p class="subtle">Lihat semua data dari menu Pengumpulan.</p>
        </div>
        <a class="btn small" href="#/attempts">Lihat semua</a>
      </div>
      <div class="divider"></div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Kandidat</th><th>Test</th><th>Tanggal</th><th>Status</th><th></th></tr></thead>
          <tbody>${latest || '<tr><td colspan="5">Belum ada pengumpulan.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  `;
}

function adminTestsPage() {
  loadAdminTests();
  if (hasLoadError('admin-tests')) return errorPanel('admin-tests', 'Daftar test gagal dimuat');
  if (!state.adminTestsLoaded) return loading('Memuat test...');

  const testList = state.adminTests.map((test) => `
    <article class="list-item admin-test-item">
      <div>
        <strong>${escapeHtml(test.title)}</strong>
        <p class="subtle">${escapeHtml(test.slug)} - ${Number(test.question_count || 0)} soal - ${Number(test.attempt_count || 0)} pengumpulan</p>
      </div>
      <div class="actions">
        <span class="pill ${test.is_active ? 'ok' : ''}">${test.is_active ? 'Aktif' : 'Nonaktif'}</span>
        <span class="token-badge">${escapeHtml(test.access_code || '------')}</span>
        <button class="btn small" data-action="refresh-token" data-id="${test.id}" type="button">Refresh token</button>
        <a class="btn small" href="#/tests/${test.id}">Edit</a>
        <button class="btn small danger" data-action="delete-test" data-id="${test.id}" type="button">Hapus</button>
      </div>
    </article>
  `).join('');

  return `
    <div class="page-head">
      <div>
        <h1 class="section-title">Test dan soal</h1>
        <p class="subtle">Kelola test, token client, section, dan soal.</p>
      </div>
      <button class="btn small" data-action="refresh-admin" type="button">Refresh</button>
    </div>
    <section class="admin-split">
      <form class="panel pad" data-form="admin-new-test">
        <h2 class="section-title">Buat test</h2>
        <div class="divider"></div>
        <div class="field">
          <label>Judul</label>
          <input class="input" name="title" required placeholder="Nama test">
        </div>
        <div class="field">
          <label>Durasi menit</label>
          <input class="input" name="duration_minutes" type="number" min="0" placeholder="Opsional">
        </div>
        <label class="choice">
          <input name="is_active" type="checkbox" checked>
          <span>Aktif</span>
        </label>
        <button class="btn primary" type="submit">Buat</button>
      </form>
      <div class="panel pad">
        <h2 class="section-title">Daftar test</h2>
        <div class="divider"></div>
        <div class="list">${testList || '<div class="empty">Belum ada test.</div>'}</div>
      </div>
    </section>
  `;
}

function adminAttemptsPage() {
  loadAdminTests();
  loadAdminAttempts();
  if (hasLoadError('admin-tests')) return errorPanel('admin-tests', 'Filter test gagal dimuat');
  if (hasLoadError('admin-attempts')) return errorPanel('admin-attempts', 'Pengumpulan gagal dimuat');
  if (!state.adminTestsLoaded || !state.adminAttemptsLoaded) return loading('Memuat pengumpulan...');

  const filters = state.adminAttemptFilters;
  const statusTabs = [
    ['all', 'SEMUA'],
    ['in_progress', 'MENGERJAKAN'],
    ['submitted', 'DIKUMPULKAN']
  ].map(([value, label]) => `
    <button class="tab-btn ${filters.status === value ? 'active' : ''}" data-action="attempt-status-tab" data-status="${value}" type="button">${label}</button>
  `).join('');
  const testOptions = state.adminTests.map((test) => `
    <option value="${test.id}" ${String(filters.testId) === String(test.id) ? 'selected' : ''}>${escapeHtml(test.title)}</option>
  `).join('');
  const attempts = state.adminAttempts.map((attempt) => {
    const status = String(attempt.status || '').toLowerCase();
    const statusClass = status === 'submitted' ? 'submitted' : status === 'in_progress' ? 'progress' : '';
    return `
      <tr>
        <td class="check-cell" data-label="Pilih">
          <input class="table-check" data-attempt-check type="checkbox" value="${attempt.id}" aria-label="Pilih hasil ${escapeHtml(attempt.candidate_name)}">
        </td>
        <td class="candidate-cell" data-label="Kandidat">
          <strong>${escapeHtml(attempt.candidate_name)}</strong>
          <span>${escapeHtml(attempt.candidate_phone || 'WhatsApp kosong')}</span>
        </td>
        <td class="test-cell" data-label="Test">
          <span>${escapeHtml(attempt.test_title)}</span>
        </td>
        <td class="date-cell" data-label="Tanggal test">${formatDate(attempt.started_at)}</td>
        <td data-label="Status"><span class="status-badge ${statusClass}">${escapeHtml(formatStatus(attempt.status))}</span></td>
        <td class="score-cell" data-label="Nilai">
          <strong>${formatNumber(attempt.total_score)}</strong>
          <span>/ ${formatNumber(attempt.max_score)}</span>
        </td>
        <td class="actions-cell" data-label="Aksi">
          <div class="row-actions">
            <a class="btn small" href="#/attempts/${attempt.id}">Detail</a>
            <button class="btn small danger" data-action="delete-attempt" data-id="${attempt.id}" type="button">Hapus</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  return `
    <div class="page-head">
      <div>
        <h1 class="section-title">Pengumpulan</h1>
        <p class="subtle">Filter hasil agar data lama tidak bercampur dengan test baru.</p>
      </div>
      <button class="btn small" data-action="refresh-attempts" type="button">Refresh</button>
    </div>
    <section class="panel pad">
      <div class="tabs">${statusTabs}</div>
      <form class="filters" data-form="admin-attempt-filter">
        <div class="field">
          <label>Kandidat / WhatsApp</label>
          <input class="input" name="q" value="${escapeHtml(filters.q)}" placeholder="Cari nama, nomor, atau test">
        </div>
        <div class="field">
          <label>Test</label>
          <select class="select" name="testId">
            <option value="">Semua test</option>
            ${testOptions}
          </select>
        </div>
        <div class="field">
          <label>Dari tanggal</label>
          <input class="input" name="dateFrom" type="date" value="${escapeHtml(filters.dateFrom)}">
        </div>
        <div class="field">
          <label>Sampai tanggal</label>
          <input class="input" name="dateTo" type="date" value="${escapeHtml(filters.dateTo)}">
        </div>
        <div class="filter-actions">
          <button class="btn primary" type="submit">Terapkan</button>
          <button class="btn" data-action="reset-attempt-filters" type="button">Reset</button>
        </div>
      </form>
      <div class="bulk-bar">
        <label class="bulk-select">
          <input class="table-check" data-action="toggle-attempt-selection" type="checkbox" ${state.adminAttempts.length ? '' : 'disabled'}>
          <span>Pilih semua</span>
        </label>
        <button class="btn small danger" data-action="delete-selected-attempts" type="button" disabled>Hapus terpilih</button>
        <span class="subtle" data-selected-attempt-count>Pilih hasil yang ingin dihapus.</span>
      </div>
      <div class="table-wrap">
        <table class="table attempt-table">
          <thead><tr><th class="check-cell"></th><th>Kandidat</th><th>Test</th><th>Tanggal test</th><th>Status</th><th>Nilai</th><th>Aksi</th></tr></thead>
          <tbody>${attempts || '<tr><td colspan="7">Belum ada data sesuai filter.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  `;
}

function adminUsersPage() {
  loadAdminUsers();
  if (hasLoadError('admin-users')) return errorPanel('admin-users', 'Akun admin gagal dimuat');
  if (!state.adminUsersLoaded) return loading('Memuat admin...');

  const users = state.adminUsers.map((user) => `
    <article class="list-item">
      <div>
        <strong>${escapeHtml(user.name)}</strong>
        <p class="subtle">${escapeHtml(user.email)} - ${escapeHtml(user.role)}</p>
      </div>
      <span class="pill ${user.is_active ? 'ok' : ''}">${user.is_active ? 'Aktif' : 'Nonaktif'}</span>
    </article>
  `).join('');

  return `
    <div class="page-head">
      <div>
        <h1 class="section-title">Akun admin</h1>
        <p class="subtle">Tambah dan pantau akun administrator.</p>
      </div>
    </div>
    <section class="admin-split">
      <form class="panel pad" data-form="admin-new-user">
        <h2 class="section-title">Tambah admin</h2>
        <div class="divider"></div>
        <div class="field">
          <label>Nama</label>
          <input class="input" name="name" required>
        </div>
        <div class="field">
          <label>Email</label>
          <input class="input" name="email" type="email" required>
        </div>
        <div class="field">
          <label>Password</label>
          <input class="input" name="password" type="password" minlength="6" required>
        </div>
        <button class="btn primary" type="submit">Tambah</button>
      </form>
      <div class="panel pad">
        <h2 class="section-title">Daftar admin</h2>
        <div class="divider"></div>
        <div class="list">${users || '<div class="empty">Belum ada admin.</div>'}</div>
      </div>
    </section>
  `;
}

function questionTypeOptions(selected) {
  return questionTypes.map(([value, label]) => `<option value="${value}" ${selected === value ? 'selected' : ''}>${label}</option>`).join('');
}

function questionTypeLabel(type) {
  return questionTypes.find(([value]) => value === type)?.[1] || type;
}

function questionTypeHint(type) {
  const hints = {
    short_text: 'Jawaban pendek seperti angka, warna, atau istilah.',
    long_text: 'Jawaban panjang yang biasanya dikoreksi manual oleh admin.',
    multiple_choice: 'Admin menambahkan opsi dan menandai pilihan yang benar.',
    color_swatch: 'Website menampilkan contoh warna dari picker warna.',
    image_text: 'Soal menampilkan gambar dan kandidat mengisi jawaban teks.'
  };
  return hints[type] || 'Pilih tipe soal sesuai kebutuhan.';
}

function adminOptionForm(option) {
  return `
    <form class="option-row" data-form="admin-option" data-option-id="${option.id}">
      <div class="field">
        <label>Label</label>
        <input class="input" name="label" value="${escapeHtml(option.label)}" required>
      </div>
      <div class="field">
        <label>Value</label>
        <input class="input" name="value" value="${escapeHtml(option.value || '')}">
      </div>
      <label class="choice">
        <input name="is_correct" type="checkbox" ${option.is_correct ? 'checked' : ''}>
        <span>Benar</span>
      </label>
      <div class="field">
        <label>Urutan</label>
        <input class="input" name="sort_order" type="number" value="${option.sort_order || 0}">
      </div>
      <div class="actions">
        <button class="btn small" type="submit">Simpan</button>
        <button class="btn small danger" data-action="delete-option" data-id="${option.id}" type="button">Hapus</button>
      </div>
    </form>
  `;
}

function adminColorControls(config, hidden = false) {
  const colors = Array.isArray(config?.colors) && config.colors.length ? config.colors : ['#ff0000'];
  const safeColors = [...colors, '#ffffff', '#ffffff'].slice(0, 3).map((color) => /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#ffffff');
  const colorCount = Math.max(1, Math.min(3, colors.length || 1));
  const layout = config?.layout === 'stacked' ? 'stacked' : 'single';

  return `
    <div class="field full swatch-config ${hidden ? 'is-hidden' : ''}" data-swatch-config>
      <label>Pengaturan warna</label>
      <div class="swatch-config-grid">
        <div class="field">
          <label>Jumlah warna</label>
          <select class="select" name="swatch_color_count">
            <option value="1" ${colorCount === 1 ? 'selected' : ''}>1 warna</option>
            <option value="2" ${colorCount === 2 ? 'selected' : ''}>2 warna</option>
            <option value="3" ${colorCount === 3 ? 'selected' : ''}>3 warna</option>
          </select>
        </div>
        <div class="field">
          <label>Layout</label>
          <select class="select" name="swatch_layout">
            <option value="single" ${layout === 'single' ? 'selected' : ''}>Tunggal</option>
            <option value="stacked" ${layout === 'stacked' ? 'selected' : ''}>Bertumpuk</option>
          </select>
        </div>
        ${safeColors.map((color, index) => `
          <div class="field color-field" data-color-index="${index + 1}">
            <label>Warna ${index + 1}</label>
            <div class="color-control">
              <input name="swatch_color_${index + 1}" type="color" value="${escapeHtml(color)}">
              <input class="input" name="swatch_color_text_${index + 1}" value="${escapeHtml(color)}" placeholder="#ff0000">
            </div>
          </div>
        `).join('')}
      </div>
      <p class="subtle">Pengaturan ini hanya dipakai untuk tipe soal Swatch warna.</p>
    </div>
  `;
}

function adminQuestionForm(question, displayNumber) {
  const colorControls = adminColorControls(question.config || {}, question.type !== 'color_swatch');
  const answerKey = question.type === 'multiple_choice'
    ? `<div class="info-box full">Kunci pilihan ganda diatur dari daftar opsi. Tandai satu atau beberapa opsi sebagai <strong>Benar</strong>.</div>`
    : `<div class="field full">
        <label>Kunci jawaban</label>
        <textarea class="textarea compact" name="answer_key" placeholder="Pisahkan alternatif jawaban dengan tanda |">${escapeHtml(question.answer_key || '')}</textarea>
        <p class="subtle">Contoh: <code>500|lima ratus</code>. Kosongkan jika soal akan dikoreksi manual.</p>
      </div>`;
  const options = question.type === 'multiple_choice'
    ? `
      <div class="divider"></div>
      <h4 class="compact-title">Opsi pilihan</h4>
      <div class="grid">
        ${(question.options || []).map(adminOptionForm).join('') || '<div class="empty">Belum ada opsi.</div>'}
      </div>
      <div class="actions">
        <button class="btn small" data-action="add-option" data-question-id="${question.id}" type="button">Tambah opsi</button>
      </div>
    `
    : '';

  return `
    <article class="question-editor">
      <div class="editor-head">
        <div>
          <span class="pill">${escapeHtml(questionTypeLabel(question.type))}</span>
          <strong>Soal ${displayNumber}</strong>
        </div>
        ${question.image_url ? `<img class="thumb" src="${escapeHtml(question.image_url)}" alt="Preview gambar">` : ''}
      </div>
      <form data-form="admin-question" data-question-id="${question.id}">
        <div class="form-grid question-form-grid">
          <section class="editor-group full">
            <div class="group-title">
              <strong>Konten soal</strong>
              <span>${escapeHtml(questionTypeHint(question.type))}</span>
            </div>
            <div class="form-grid">
              <div class="field">
                <label>Tipe soal</label>
                <select class="select" name="type">${questionTypeOptions(question.type)}</select>
              </div>
              <div class="field">
                <label>Urutan tampilan</label>
                <input class="input" name="sort_order" type="number" value="${question.sort_order || 0}">
                <p class="subtle">Dipakai untuk mengurutkan. Nomor soal tampil otomatis.</p>
              </div>
              <div class="field full">
                <label>Pertanyaan</label>
                <textarea class="textarea" name="prompt" required>${escapeHtml(cleanQuestionPrompt(question.prompt))}</textarea>
              </div>
              <div class="field full">
                <label>Instruksi tambahan</label>
                <textarea class="textarea compact" name="helper_text" placeholder="Opsional, tampil di bawah pertanyaan">${escapeHtml(question.helper_text || '')}</textarea>
              </div>
            </div>
          </section>

          <section class="editor-group full">
            <div class="group-title">
              <strong>Media</strong>
              <span>Upload gambar hanya jika soal membutuhkan gambar.</span>
            </div>
            <div class="field full">
              <label>Gambar opsional</label>
              <div class="media-tools">
                <input class="input" name="image_url" value="${escapeHtml(question.image_url || '')}" placeholder="/assets/excel/image2.png">
                <label class="btn file-btn">
                  Upload
                  <input data-image-upload type="file" accept="image/png,image/jpeg,image/webp,image/gif">
                </label>
              </div>
              <p class="subtle">Kosongkan jika soal tidak menggunakan gambar.</p>
            </div>
            ${colorControls}
          </section>

          <section class="editor-group full">
            <div class="group-title">
              <strong>Penilaian</strong>
              <span>Atur bobot dan kunci agar sistem bisa menilai otomatis.</span>
            </div>
            <div class="form-grid">
              <div class="field">
                <label>Bobot soal</label>
                <input class="input" name="points" type="number" step="0.01" value="${question.points}">
              </div>
              <label class="choice">
                <input name="required" type="checkbox" ${question.required ? 'checked' : ''}>
                <span>Wajib diisi</span>
              </label>
              <label class="choice">
                <input name="case_sensitive" type="checkbox" ${question.case_sensitive ? 'checked' : ''}>
                <span>Case sensitive</span>
              </label>
              ${answerKey}
            </div>
          </section>
        </div>
        <div class="divider"></div>
        <div class="actions">
          <button class="btn primary" type="submit">Simpan soal</button>
          <button class="btn danger" data-action="delete-question" data-id="${question.id}" type="button">Hapus soal</button>
        </div>
      </form>
      ${options}
    </article>
  `;
}

function adminSectionForm(section, startNumber = 0) {
  const questions = (section.questions || []).map((question, index) => adminQuestionForm(question, startNumber + index + 1)).join('');
  return `
    <article class="section-editor">
      <form data-form="admin-section" data-section-id="${section.id}">
        <div class="form-grid">
          <div class="field full">
            <label>Judul section</label>
            <input class="input" name="title" value="${escapeHtml(section.title)}" required>
          </div>
          <div class="field full">
            <label>Instruksi</label>
            <textarea class="textarea" name="instructions">${escapeHtml(section.instructions || '')}</textarea>
          </div>
          <div class="field">
            <label>Bobot section</label>
            <input class="input" name="points" type="number" step="0.01" value="${section.points || 0}">
          </div>
          <div class="field">
            <label>Urutan</label>
            <input class="input" name="sort_order" type="number" value="${section.sort_order || 0}">
          </div>
        </div>
        <div class="divider"></div>
        <div class="actions">
          <button class="btn small primary" type="submit">Simpan section</button>
          <button class="btn small" data-action="add-question" data-section-id="${section.id}" type="button">Tambah soal</button>
          <button class="btn small danger" data-action="delete-section" data-id="${section.id}" type="button">Hapus section</button>
        </div>
      </form>
      <div class="divider"></div>
      <div class="grid">${questions || '<div class="empty">Section ini belum memiliki soal.</div>'}</div>
    </article>
  `;
}

function adminTestPage(id) {
  const key = `admin-test-${id}`;
  loadAdminTest(id);
  if (hasLoadError(key)) return errorPanel(key, 'Detail test gagal dimuat');
  if (!state.adminCurrent || state.adminCurrent.id !== Number(id)) return loading('Memuat test...');

  const test = state.adminCurrent;
  let questionNumber = 0;
  const sections = test.sections.map((section) => {
    const html = adminSectionForm(section, questionNumber);
    questionNumber += (section.questions || []).length;
    return html;
  }).join('');

  return `
    <div class="page-head">
      <div>
        <h1 class="section-title">Edit test</h1>
        <p class="subtle">${escapeHtml(test.title)} - ${questionNumber} soal</p>
      </div>
      <div class="actions">
        <a class="btn" href="#/tests">Kembali</a>
        <a class="btn" href="/client#/test/${escapeHtml(test.slug)}">Preview client</a>
      </div>
    </div>
    <section class="panel pad admin-detail-panel">
      <form data-form="admin-test-meta" data-test-id="${test.id}">
        <div class="form-grid">
          <div class="field">
            <label>Judul</label>
            <input class="input" name="title" value="${escapeHtml(test.title)}" required>
          </div>
          <div class="field">
            <label>Slug</label>
            <input class="input" name="slug" value="${escapeHtml(test.slug)}" required>
          </div>
          <div class="field full">
            <label>Deskripsi</label>
            <textarea class="textarea" name="description">${escapeHtml(test.description || '')}</textarea>
          </div>
          <div class="field">
            <label>Durasi menit</label>
            <input class="input" name="duration_minutes" type="number" value="${test.duration_minutes || ''}">
          </div>
          <label class="choice">
            <input name="is_active" type="checkbox" ${test.is_active ? 'checked' : ''}>
            <span>Test aktif</span>
          </label>
          <div class="field">
            <label>Token client</label>
            <div class="token-row">
              <span class="token-badge large">${escapeHtml(test.access_code || '------')}</span>
              <button class="btn" data-action="refresh-token" data-id="${test.id}" type="button">Refresh token</button>
            </div>
          </div>
        </div>
        <div class="divider"></div>
        <div class="actions">
          <button class="btn primary" type="submit">Simpan test</button>
          <button class="btn" data-action="add-section" data-test-id="${test.id}" type="button">Tambah section</button>
        </div>
      </form>
    </section>
    <section class="grid admin-section-stack">
      ${sections || '<div class="empty">Belum ada section.</div>'}
    </section>
  `;
}

function adminAttemptPage(id) {
  const key = `admin-attempt-${id}`;
  loadAdminAttemptDetail(id);
  if (hasLoadError(key)) return errorPanel(key, 'Detail hasil gagal dimuat');
  const detail = state.adminAttemptDetail;
  if (!detail || detail.attempt.id !== Number(id)) return loading('Memuat hasil...');

  const answerMap = new Map(detail.answers.map((answer) => [answer.question_id, answer]));
  const rows = flattenQuestions(detail.test).map((row) => {
    const answer = answerMap.get(row.question.id);
    const value = answer?.selected_label || answer?.answer_text || '-';
    const status = answer?.is_correct === null || answer?.is_correct === undefined ? '-' : answer.is_correct ? 'Benar' : 'Salah';
    const correction = answer?.is_correct === true || answer?.is_correct === 1
      ? `<div class="correction-summary ok">
          <strong>Benar</strong>
          <span>Skor ${formatNumber(answer?.score || 0)} / ${formatNumber(row.question.points)}</span>
        </div>`
      : `<form class="review-form" data-form="admin-review" data-attempt-id="${detail.attempt.id}" data-question-id="${row.question.id}">
          <input class="input" name="score" type="number" step="0.01" min="0" max="${row.question.points}" value="${escapeHtml(answer?.score ?? 0)}">
          <select class="select" name="is_correct">
            <option value="" ${answer?.is_correct === null || answer?.is_correct === undefined ? 'selected' : ''}>Manual</option>
            <option value="1" ${answer?.is_correct ? 'selected' : ''}>Benar</option>
            <option value="0" ${answer && (answer.is_correct === 0 || answer.is_correct === false) ? 'selected' : ''}>Salah</option>
          </select>
          <input class="input" name="correction_note" value="${escapeHtml(answer?.correction_note || '')}" placeholder="Catatan">
          <button class="btn small" type="submit">Simpan</button>
        </form>`;
    return `
      <tr>
        <td>${row.number}</td>
        <td>${escapeHtml(row.section.title)}</td>
        <td>${escapeHtml(cleanQuestionPrompt(row.question.prompt))}</td>
        <td>${escapeHtml(value)}</td>
        <td>${status}</td>
        <td>${correction}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="page-head">
      <div>
        <h1 class="section-title">Detail hasil</h1>
        <p class="subtle">${escapeHtml(detail.attempt.candidate_name)} - ${escapeHtml(detail.attempt.test_title)}</p>
      </div>
      <div class="actions">
        <a class="btn" href="#/attempts">Kembali</a>
        <a class="btn primary" href="/api/admin/attempts/${detail.attempt.id}/pdf" target="_blank" rel="noopener">Unduh PDF 1 lembar</a>
        <button class="btn danger" data-action="delete-attempt" data-id="${detail.attempt.id}" type="button">Hapus hasil</button>
      </div>
    </div>
    <section class="panel pad admin-detail-panel">
      <h1 class="section-title">${escapeHtml(detail.attempt.candidate_name)}</h1>
      <p class="subtle">${escapeHtml(detail.attempt.test_title)} · ${formatDate(detail.attempt.started_at)}</p>
      <div class="divider"></div>
      <div class="meta">
        <span class="pill">${escapeHtml(formatStatus(detail.attempt.status))}</span>
        <span class="pill">Nilai ${formatNumber(detail.attempt.total_score)} / ${formatNumber(detail.attempt.max_score)}</span>
        <span class="pill">${escapeHtml(detail.attempt.position_name || 'Bagian kosong')}</span>
        <span class="pill">${escapeHtml(detail.attempt.candidate_phone || 'WhatsApp kosong')}</span>
      </div>
    </section>
    <section class="panel pad admin-detail-panel">
      <table class="table">
        <thead><tr><th>No</th><th>Section</th><th>Soal</th><th>Jawaban</th><th>Status</th><th>Koreksi admin</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </section>
  `;
}

function render() {
  const route = parseRoute();
  let content = '';
  let active = APP_MODE;

  if (APP_MODE === 'admin') {
    if (!state.user) content = loginPage();
    else if (route.name === 'admin') content = adminFrame(adminHomePage(), 'dashboard');
    else if (route.name === 'admin-tests') content = adminFrame(adminTestsPage(), 'tests');
    else if (route.name === 'admin-attempts') content = adminFrame(adminAttemptsPage(), 'attempts');
    else if (route.name === 'admin-users') content = adminFrame(adminUsersPage(), 'users');
    else if (route.name === 'admin-test') content = adminFrame(adminTestPage(route.id), 'tests');
    else if (route.name === 'admin-attempt') content = adminFrame(adminAttemptPage(route.id), 'attempts');
  } else {
    if (route.name === 'home') content = homePage();
    if (route.name === 'test') content = startTestPage(route.slug);
    if (route.name === 'attempt') content = attemptPage(route.id);
  }

  app.innerHTML = shell(content, active);
  if (route.name === 'attempt' && state.attempt && state.activeTest) {
    updateTimer();
  }
}

function collectForm(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  form.querySelectorAll('input[type="checkbox"][name]').forEach((input) => {
    data[input.name] = input.checked;
  });
  return data;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

async function uploadQuestionImage(input) {
  const file = input.files?.[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showToast('File harus berupa gambar.');
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    showToast('Ukuran gambar maksimal 5 MB.');
    return;
  }

  const form = input.closest('form');
  const urlInput = form?.querySelector('input[name="image_url"]');
  try {
    const dataUrl = await readFileAsDataUrl(file);
    const result = await api('/api/admin/uploads/image', {
      method: 'POST',
      body: { fileName: file.name, dataUrl }
    });
    if (urlInput) urlInput.value = result.image_url;
    showToast('Gambar diupload. Simpan soal untuk memakai URL ini.');
  } catch (error) {
    showToast(error.message);
  } finally {
    input.value = '';
  }
}

function syncColorControl(input) {
  const form = input.closest('form');
  if (!form) return;

  const colorMatch = (input.name || '').match(/^swatch_color_(\d+)$/);
  const textMatch = (input.name || '').match(/^swatch_color_text_(\d+)$/);

  if (colorMatch) {
    const text = form.querySelector(`[name="swatch_color_text_${colorMatch[1]}"]`);
    if (text) text.value = input.value;
  }

  if (textMatch && /^#[0-9a-fA-F]{6}$/.test(input.value.trim())) {
    const picker = form.querySelector(`[name="swatch_color_${textMatch[1]}"]`);
    if (picker) picker.value = input.value.trim();
  }
}

function updateAnswerFromElement(element) {
  const questionId = Number(element.dataset.answerQuestion);
  if (!state.answers[questionId]) state.answers[questionId] = {};

  if (element.dataset.answerType === 'option') {
    state.answers[questionId].selectedOptionId = Number(element.value);
  } else {
    state.answers[questionId].answerText = element.value;
  }

  const index = flattenQuestions(state.activeTest).findIndex((row) => row.question.id === questionId);
  const dot = document.querySelector(`.question-dot[data-index="${index}"]`);
  if (dot && isAnswered(state.answers[questionId])) dot.classList.add('answered');
  writeAttemptDraft();
}

async function saveAllAnswers() {
  if (!state.attempt || !state.attempt.token) return;
  const answers = Object.entries(state.answers)
    .map(([questionId, answer]) => ({
      questionId: Number(questionId),
      ...normalizeAnswerPayload(answer)
    }))
    .filter((answer) => {
      const savedKey = JSON.stringify({
        answerText: answer.answerText,
        selectedOptionId: answer.selectedOptionId
      });
      return state.savedAnswers.get(answer.questionId) !== savedKey;
    });

  if (!answers.length) return;

  const result = await api(`/api/attempts/${state.attempt.id}/answers`, {
    method: 'PUT',
    headers: attemptHeaders(),
    body: { answers }
  });

  if (Number(result.saved || 0) !== answers.length) {
    throw new Error('Sebagian jawaban gagal disimpan. Periksa koneksi lalu coba kumpulkan lagi.');
  }

  answers.forEach((answer) => {
    state.savedAnswers.set(answer.questionId, JSON.stringify({
      answerText: answer.answerText,
      selectedOptionId: answer.selectedOptionId
    }));
  });
}

async function submitCurrentAttempt(message = 'Test dikumpulkan.') {
  if (!state.attempt || state.attempt.status === 'submitted') return;
  await saveAllAnswers();
  const result = await api(`/api/attempts/${state.attempt.id}/submit`, {
    method: 'POST',
    headers: attemptHeaders(),
    body: {}
  });
  state.result = { status: result.attempt.status };
  state.attempt.status = 'submitted';
  clearAttemptDraft(state.attempt.id);
  stopTimer();
  showToast(message);
  render();
}

async function autoSubmitAttempt() {
  try {
    await submitCurrentAttempt('Waktu habis. Test dikumpulkan otomatis.');
  } catch (error) {
    showToast(error.message);
  }
}

async function reloadAdminTest() {
  const id = state.adminCurrent?.id;
  if (id) await loadAdminTest(id, true);
}

async function handleSubmit(event) {
  const form = event.target;
  const kind = form.dataset.form;
  if (!kind) return;
  event.preventDefault();
  const data = collectForm(form);

  try {
    if (kind === 'login') {
      const result = await api('/api/auth/login', { method: 'POST', body: data });
      state.user = result.user;
      state.adminTestsLoaded = false;
      state.adminAttemptsLoaded = false;
      state.adminUsersLoaded = false;
      state.loadErrors = {};
      location.hash = '#/';
      render();
      showToast('Login berhasil.');
    }

    if (kind === 'start-test') {
      const result = await api(`/api/tests/${form.dataset.slug}/attempts`, { method: 'POST', body: data });
      state.attempt = result.attempt;
      state.activeTest = result.test;
      state.activeTestSlug = result.test.slug;
      state.answers = {};
      state.savedAnswers = new Map();
      state.result = null;
      localStorage.setItem(attemptTokenKey(result.attempt.id), result.attempt.token);
      clearAttemptDraft(result.attempt.id);
      startTimer();
      location.hash = `#/attempt/${result.attempt.id}`;
    }

    if (kind === 'admin-new-test') {
      const result = await api('/api/admin/tests', { method: 'POST', body: data });
      state.adminTestsLoaded = false;
      location.hash = `#/tests/${result.test.id}`;
      showToast('Test baru dibuat.');
    }

    if (kind === 'admin-new-user') {
      await api('/api/admin/users', { method: 'POST', body: data });
      form.reset();
      state.adminUsersLoaded = false;
      await loadAdminUsers(true);
      showToast('Admin ditambahkan.');
    }

    if (kind === 'admin-attempt-filter') {
      state.adminAttemptFilters = {
        ...state.adminAttemptFilters,
        q: String(data.q || '').trim(),
        testId: data.testId || '',
        dateFrom: data.dateFrom || '',
        dateTo: data.dateTo || ''
      };
      state.adminAttemptsLoaded = false;
      await loadAdminAttempts(true);
    }

    if (kind === 'admin-test-meta') {
      await api(`/api/admin/tests/${form.dataset.testId}`, { method: 'PUT', body: data });
      state.adminTestsLoaded = false;
      await reloadAdminTest();
      showToast('Test disimpan.');
    }

    if (kind === 'admin-section') {
      await api(`/api/admin/sections/${form.dataset.sectionId}`, { method: 'PUT', body: data });
      await reloadAdminTest();
      showToast('Section disimpan.');
    }

    if (kind === 'admin-question') {
      const payload = { ...data };
      if (payload.type === 'color_swatch') {
        const count = Math.max(1, Math.min(3, Number(payload.swatch_color_count || 1)));
        const colors = [];
        for (let index = 1; index <= count; index += 1) {
          const color = String(payload[`swatch_color_text_${index}`] || payload[`swatch_color_${index}`] || '').trim();
          colors.push(/^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : '#ffffff');
        }
        payload.config = {
          colors,
          layout: payload.swatch_layout === 'stacked' ? 'stacked' : 'single'
        };
      } else {
        payload.config = null;
      }
      delete payload.swatch_color_count;
      delete payload.swatch_layout;
      for (let index = 1; index <= 3; index += 1) {
        delete payload[`swatch_color_${index}`];
        delete payload[`swatch_color_text_${index}`];
      }
      await api(`/api/admin/questions/${form.dataset.questionId}`, { method: 'PUT', body: payload });
      await reloadAdminTest();
      showToast('Soal disimpan.');
    }

    if (kind === 'admin-option') {
      await api(`/api/admin/options/${form.dataset.optionId}`, { method: 'PUT', body: data });
      await reloadAdminTest();
      showToast('Opsi disimpan.');
    }

    if (kind === 'admin-review') {
      await api(`/api/admin/attempts/${form.dataset.attemptId}/answers/${form.dataset.questionId}/review`, {
        method: 'PUT',
        body: data
      });
      await loadAdminAttemptDetail(form.dataset.attemptId, true);
      state.adminAttemptsLoaded = false;
      showToast('Koreksi disimpan.');
    }
  } catch (error) {
    showToast(error.message);
  }
}

async function handleClick(event) {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;

  try {
    if (action === 'retry-load') {
      await retryLoad(button.dataset.loadKey || '');
    }

    if (action === 'logout') {
      await api('/api/auth/logout', { method: 'POST', body: {} });
      state.user = null;
      state.adminTestsLoaded = false;
      state.adminUsersLoaded = false;
      state.loadErrors = {};
      location.hash = '#/';
      render();
    }

    if (action === 'goto-question') {
      state.currentQuestion = Number(button.dataset.index || 0);
      render();
    }

    if (action === 'prev-question') {
      state.currentQuestion = Math.max(0, state.currentQuestion - 1);
      render();
    }

    if (action === 'next-question') {
      state.currentQuestion += 1;
      render();
    }

    if (action === 'submit-attempt') {
      await submitCurrentAttempt();
    }

    if (action === 'refresh-admin') {
      state.adminTestsLoaded = false;
      state.adminAttemptsLoaded = false;
      state.adminUsersLoaded = false;
      await Promise.all([loadAdminTests(true), loadAdminAttempts(true), loadAdminUsers(true)]);
    }

    if (action === 'refresh-attempts') {
      state.adminAttemptsLoaded = false;
      await loadAdminAttempts(true);
    }

    if (action === 'attempt-status-tab') {
      state.adminAttemptFilters.status = button.dataset.status || 'all';
      state.adminAttemptsLoaded = false;
      await loadAdminAttempts(true);
    }

    if (action === 'reset-attempt-filters') {
      state.adminAttemptFilters = {
        status: 'all',
        testId: '',
        q: '',
        dateFrom: '',
        dateTo: ''
      };
      state.adminAttemptsLoaded = false;
      await loadAdminAttempts(true);
    }

    if (action === 'toggle-attempt-selection') {
      document.querySelectorAll('[data-attempt-check]').forEach((input) => {
        input.checked = button.checked;
      });
      updateAttemptBulkState();
    }

    if (action === 'delete-selected-attempts') {
      const ids = selectedAttemptIds();
      if (!ids.length) {
        showToast('Pilih hasil test yang ingin dihapus.');
        return;
      }
      if (!confirm(`Hapus ${ids.length} hasil test terpilih beserta semua jawabannya?`)) return;
      const result = await api('/api/admin/attempts/bulk', { method: 'DELETE', body: { ids } });
      state.adminAttemptsLoaded = false;
      state.adminAttemptDetail = null;
      await loadAdminAttempts(true);
      showToast(`${formatNumber(result.deleted || ids.length)} hasil test dihapus.`);
    }

    if (action === 'delete-attempt') {
      if (!confirm('Hapus hasil test ini beserta semua jawabannya?')) return;
      await api(`/api/admin/attempts/${button.dataset.id}`, { method: 'DELETE', body: {} });
      state.adminAttemptsLoaded = false;
      state.adminAttemptDetail = null;
      await loadAdminAttempts(true);
      if (parseRoute().name === 'admin-attempt') location.hash = '#/attempts';
      showToast('Hasil test dihapus.');
    }

    if (action === 'refresh-token') {
      await api(`/api/admin/tests/${button.dataset.id}/token`, { method: 'POST', body: {} });
      state.adminTestsLoaded = false;
      if (state.adminCurrent?.id === Number(button.dataset.id)) await loadAdminTest(button.dataset.id, true);
      await loadAdminTests(true);
      showToast('Token test diperbarui.');
    }

    if (action === 'delete-test') {
      if (!confirm('Hapus test ini beserta section, soal, dan attempt?')) return;
      await api(`/api/admin/tests/${button.dataset.id}`, { method: 'DELETE', body: {} });
      state.adminTestsLoaded = false;
      await loadAdminTests(true);
      showToast('Test dihapus.');
    }

    if (action === 'add-section') {
      await api(`/api/admin/tests/${button.dataset.testId}/sections`, {
        method: 'POST',
        body: { title: 'Section baru', points: 0, sort_order: 0 }
      });
      await reloadAdminTest();
      showToast('Section ditambahkan.');
    }

    if (action === 'delete-section') {
      if (!confirm('Hapus section dan semua soalnya?')) return;
      await api(`/api/admin/sections/${button.dataset.id}`, { method: 'DELETE', body: {} });
      await reloadAdminTest();
      showToast('Section dihapus.');
    }

    if (action === 'add-question') {
      await api(`/api/admin/sections/${button.dataset.sectionId}/questions`, {
        method: 'POST',
        body: { prompt: 'Soal baru', type: 'short_text', points: 1, required: true }
      });
      await reloadAdminTest();
      showToast('Soal ditambahkan.');
    }

    if (action === 'delete-question') {
      if (!confirm('Hapus soal ini?')) return;
      await api(`/api/admin/questions/${button.dataset.id}`, { method: 'DELETE', body: {} });
      await reloadAdminTest();
      showToast('Soal dihapus.');
    }

    if (action === 'add-option') {
      await api(`/api/admin/questions/${button.dataset.questionId}/options`, {
        method: 'POST',
        body: { label: 'Pilihan baru', value: '', is_correct: false, sort_order: 0 }
      });
      await reloadAdminTest();
      showToast('Opsi ditambahkan.');
    }

    if (action === 'delete-option') {
      await api(`/api/admin/options/${button.dataset.id}`, { method: 'DELETE', body: {} });
      await reloadAdminTest();
      showToast('Opsi dihapus.');
    }
  } catch (error) {
    showToast(error.message);
  }
}

document.addEventListener('submit', handleSubmit);
document.addEventListener('click', handleClick);
document.addEventListener('input', (event) => {
  if (event.target.matches('input[name^="swatch_color_"]')) {
    syncColorControl(event.target);
  }

  const element = event.target.closest('[data-answer-question]');
  if (element && element.dataset.answerType === 'text') updateAnswerFromElement(element);
});
document.addEventListener('change', (event) => {
  const selectAllAttempts = event.target.closest('[data-action="toggle-attempt-selection"]');
  if (selectAllAttempts) {
    document.querySelectorAll('[data-attempt-check]').forEach((input) => {
      input.checked = selectAllAttempts.checked;
    });
    updateAttemptBulkState();
    return;
  }

  if (event.target.closest('[data-attempt-check]')) {
    updateAttemptBulkState();
    return;
  }

  const imageInput = event.target.closest('[data-image-upload]');
  if (imageInput) {
    uploadQuestionImage(imageInput);
    return;
  }

  if (event.target.matches('select[name="type"]')) {
    const form = event.target.closest('form');
    const swatchConfig = form?.querySelector('[data-swatch-config]');
    if (swatchConfig) {
      swatchConfig.classList.toggle('is-hidden', event.target.value !== 'color_swatch');
    }
  }

  const element = event.target.closest('[data-answer-question]');
  if (element && element.dataset.answerType === 'option') {
    updateAnswerFromElement(element);
    render();
  }
});
window.addEventListener('hashchange', render);

loadMe().finally(render);
