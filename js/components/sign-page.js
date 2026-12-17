// ============================================================
// js/components/sign-page.js — v31.0.0 FULL FIX + SUCCESS OVERLAY
// ============================================================
// CHANGELOG v31.0.0 (dari v30.0.3):
//   ✅ NEW: Success overlay "BERHASIL" besar — TIDAK redirect otomatis
//   ✅ NEW: Tombol manual "Buka Halaman <NextRole>" (link biasa)
//   ✅ NEW: Tombol "TTD Peserta Lain" (reload) & "Kembali ke Dashboard"
//   ✅ NEW: Info blok "tahap Anda selesai, halaman berikut dibuka terpisah"
//   ✅ NEW: Tahap terakhir (Instruktur) → info "sertifikat siap"
//   ✅ KEEP: Semua fitur v30.0.3 (queue, bulk, password cache, retry, fallback)
//   ✅ FIX: Hapus window.scrollTo + await loadPeserta setelah sukses
//   ✅ FIX: loadPeserta di background (non-blocking) setelah overlay
//   ✅ FIX: Guard double-submit saat overlay tampil
// ============================================================

import {
  showToast,
  escapeHtml,
  getUserRole,
  getUserData,
  loadAuthState,
  getPesertaList,
  getAlumniList,
  submitDigitalSignature,
  bulkSignForRole,
  getSignatureOrderStatus,
  verifySignPassword,
  getSignatureQueue,
} from '../core/api.js';

// ============================================================
// KONSTANTA
// ============================================================
const PASSWORD_VERIFY_DEBOUNCE_MS = 600;
const RESIZE_DEBOUNCE_MS = 200;
const SIGNATURE_CANVAS_HEIGHT = 200;
const BULK_CONFIRM_THRESHOLD = 50;
const API_RETRY_COUNT = 2;
const API_RETRY_DELAY_MS = 800;

const ALLOWED_ROLES = ['ketua_pc', 'sekretaris', 'instruktur'];

const REQUIRED_ROLES_BEFORE = {
  ketua_pc:   [],
  sekretaris: ['ketua_pc'],
  instruktur: ['ketua_pc', 'sekretaris'],
};

// Mapping role → next role + URL (untuk tombol manual di overlay)
const NEXT_ROLE_MAP = {
  ketua_pc:   { label: 'Sekretaris', url: '/bisaa/sign_sekretaris.html' },
  sekretaris: { label: 'Instruktur', url: '/bisaa/sign_instruktur.html' },
  instruktur: null,
};

// ============================================================
// UTILITAS
// ============================================================
function normalizeKey(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function getNamaLengkap(p) {
  if (!p) return '';
  return String(p.nama_lengkap || p.nama || p.nama_peserta || p.peserta_nama || '').trim();
}

function getLokasiPKD(p) {
  return String((p && (p.lokasi_pkd || p.angkatan || p.utusan)) || '').trim();
}

function isPesertaEligiblePool(p) {
  if (!p) return false;
  if (p._isAlumni || p._fromQueue) return true;
  const st = String(p.status || '').toLowerCase().trim();
  return st === 'approved' || st === 'active' || st === 'alumni' || st === 'lulus' || st === '';
}

function extractArray(res) {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  if (res.data && Array.isArray(res.data.data)) return res.data.data;
  if (Array.isArray(res.data)) return res.data;
  return [];
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function retryAsync(fn, maxRetries = API_RETRY_COUNT, delayMs = API_RETRY_DELAY_MS) {
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await fn();
      if (result && typeof result === 'object' && result.success === false) {
        const errMsg = String(result.error || '').toLowerCase();
        if (errMsg.includes('network') || errMsg.includes('timeout') || errMsg.includes('fetch')) {
          lastError = new Error(result.error);
          if (attempt < maxRetries) {
            await sleep(delayMs * (attempt + 1));
            continue;
          }
        }
      }
      return result;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(delayMs * (attempt + 1));
        continue;
      }
    }
  }
  throw lastError || new Error('Retry failed');
}

// ============================================================
// SUCCESS OVERLAY — BERHASIL besar, NO REDIRECT
// ============================================================
function showSignSuccessState(opts) {
  const {
    roleLabel = 'Penanda Tangan',
    pesertaNama = 'peserta',
    count = 1,
    isBulk = false,
    isFallback = false,
    nextRole = null,
    nextUrl = null,
  } = opts || {};

  const old = document.getElementById('signSuccessOverlay');
  if (old) old.remove();

  const form = document.getElementById('signForm');
  if (form) form.style.display = 'none';

  const overlay = document.createElement('div');
  overlay.id = 'signSuccessOverlay';
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'assertive');

  const subText = isBulk && count > 1
    ? `Tanda tangan <strong>${escapeHtml(roleLabel)}</strong> berhasil disimpan untuk <strong>${count} peserta</strong>.`
    : `Tanda tangan <strong>${escapeHtml(roleLabel)}</strong> untuk <strong>${escapeHtml(pesertaNama)}</strong> berhasil disimpan.`;

  const nextBlock = nextRole
    ? `
      <div class="success-next">
        <i class="bi bi-info-circle-fill" aria-hidden="true"></i>
        <div>
          Tahap Anda <strong>selesai</strong>.<br>
          Halaman <strong>${escapeHtml(nextRole)}</strong> dibuka <strong>terpisah</strong> —
          bukan redirect otomatis. Silakan buka dari dashboard TTD atau minta
          <strong>${escapeHtml(nextRole)}</strong> membuka halaman TTD-nya sendiri.
        </div>
      </div>`
    : `
      <div class="success-next success-next-final">
        <i class="bi bi-patch-check-fill" aria-hidden="true"></i>
        <div>
          Ini adalah <strong>tahap terakhir</strong>.<br>
          Sertifikat peserta sudah siap digenerate dari dashboard.
        </div>
      </div>`;

  const fallbackNote = isFallback
    ? `<div class="success-fallback"><i class="bi bi-exclamation-triangle-fill" aria-hidden="true"></i> Diproses via fallback per-peserta.</div>`
    : '';

  const nextBtn = (nextRole && nextUrl)
    ? `<a href="${escapeHtml(nextUrl)}" class="success-btn success-btn-primary">
         <i class="bi bi-arrow-right-circle-fill" aria-hidden="true"></i>
         Buka Halaman ${escapeHtml(nextRole)}
       </a>`
    : '';

  overlay.innerHTML = `
    <style>
      #signSuccessOverlay {
        position: fixed; inset: 0;
        background: rgba(248, 250, 252, 0.97);
        backdrop-filter: blur(6px);
        display: flex; flex-direction: column;
        align-items: center; justify-content: center;
        z-index: 9998;
        padding: 2rem 1.25rem;
        text-align: center;
        animation: signSuccessFadeIn 0.45s cubic-bezier(0.16, 1, 0.3, 1) both;
        overflow-y: auto;
      }
      @keyframes signSuccessFadeIn {
        from { opacity: 0; transform: scale(0.96); }
        to   { opacity: 1; transform: scale(1); }
      }
      #signSuccessOverlay .success-check {
        width: 96px; height: 96px;
        border-radius: 50%;
        background: linear-gradient(135deg, #16a34a, #15803d);
        color: #fff;
        display: flex; align-items: center; justify-content: center;
        font-size: 3.5rem;
        box-shadow: 0 12px 36px rgba(22, 163, 74, 0.4);
        margin-bottom: 1.5rem;
        flex-shrink: 0;
        animation: signSuccessPop 0.6s cubic-bezier(0.34, 1.56, 0.64, 1) both;
        animation-delay: 0.15s;
      }
      @keyframes signSuccessPop {
        0%   { transform: scale(0); opacity: 0; }
        60%  { transform: scale(1.15); opacity: 1; }
        100% { transform: scale(1); opacity: 1; }
      }
      #signSuccessOverlay .success-title {
        font-size: clamp(2.25rem, 9vw, 3.75rem);
        font-weight: 800;
        letter-spacing: -0.02em;
        color: #14532d;
        line-height: 1.05;
        margin-bottom: 0.6rem;
      }
      #signSuccessOverlay .success-sub {
        font-size: 1rem;
        color: #475569;
        max-width: 440px;
        line-height: 1.6;
        margin-bottom: 0.5rem;
      }
      #signSuccessOverlay .success-sub strong { color: #0f172a; }
      #signSuccessOverlay .success-role {
        display: inline-flex; align-items: center; gap: 0.4rem;
        margin-top: 0.5rem;
        padding: 0.4rem 1rem;
        border-radius: 9999px;
        background: #dcfce7;
        color: #166534;
        font-size: 0.85rem;
        font-weight: 600;
        border: 1px solid #86efac;
      }
      #signSuccessOverlay .success-next {
        margin-top: 1.5rem;
        padding: 0.9rem 1.25rem;
        border-radius: 16px;
        background: #eff6ff;
        border: 1.5px solid #bfdbfe;
        color: #1e40af;
        font-size: 0.87rem;
        line-height: 1.55;
        max-width: 440px;
        display: flex; align-items: flex-start; gap: 0.6rem;
        text-align: left;
      }
      #signSuccessOverlay .success-next.success-next-final {
        background: #f0fdf4;
        border-color: #86efac;
        color: #14532d;
      }
      #signSuccessOverlay .success-next i {
        font-size: 1.15rem; flex-shrink: 0; margin-top: 1px;
      }
      #signSuccessOverlay .success-fallback {
        margin-top: 0.75rem;
        font-size: 0.8rem;
        color: #92400e;
        background: #fef3c7;
        padding: 0.4rem 0.9rem;
        border-radius: 9999px;
        display: inline-flex; align-items: center; gap: 0.35rem;
      }
      #signSuccessOverlay .success-actions {
        margin-top: 1.75rem;
        display: flex; flex-direction: column; gap: 0.6rem;
        width: 100%; max-width: 320px;
      }
      #signSuccessOverlay .success-btn {
        border-radius: 9999px;
        padding: 0.8rem 1.5rem;
        font-weight: 600;
        font-size: 0.92rem;
        display: inline-flex; align-items: center; justify-content: center;
        gap: 0.5rem;
        text-decoration: none;
        transition: all 0.25s;
        cursor: pointer;
        border: none;
        font-family: inherit;
      }
      #signSuccessOverlay .success-btn-primary {
        background: linear-gradient(135deg, #2563eb, #1e4bb3);
        color: #fff;
        box-shadow: 0 4px 14px rgba(37, 99, 235, 0.35);
      }
      #signSuccessOverlay .success-btn-primary:hover {
        transform: translateY(-2px);
        box-shadow: 0 8px 25px rgba(37, 99, 235, 0.4);
        color: #fff;
      }
      #signSuccessOverlay .success-btn-outline {
        background: #fff;
        color: #475569;
        border: 1.5px solid #e2e8f0;
      }
      #signSuccessOverlay .success-btn-outline:hover {
        border-color: #16a34a;
        color: #16a34a;
        background: #f0fdf4;
      }
      @media (max-width: 480px) {
        #signSuccessOverlay .success-check {
          width: 80px; height: 80px; font-size: 2.75rem;
        }
        #signSuccessOverlay .success-next { font-size: 0.82rem; padding: 0.8rem 1rem; }
      }
    </style>

    <div class="success-check" aria-hidden="true">
      <i class="bi bi-check-lg"></i>
    </div>
    <div class="success-title">BERHASIL</div>
    <div class="success-sub">${subText}</div>
    <div class="success-role">
      <i class="bi bi-patch-check-fill" aria-hidden="true"></i>
      ${escapeHtml(roleLabel)} tersimpan
    </div>
    ${nextBlock}
    ${fallbackNote}
    <div class="success-actions">
      ${nextBtn}
      <a href="/bisaa/app.html#/admin/tanda-tangan" class="success-btn success-btn-outline">
        <i class="bi bi-grid-1x2-fill" aria-hidden="true"></i>
        Kembali ke Dashboard TTD
      </a>
      <button type="button" class="success-btn success-btn-outline" id="signSuccessAnotherBtn">
        <i class="bi bi-plus-circle" aria-hidden="true"></i>
        TTD Peserta Lain
      </button>
    </div>
  `;

  document.body.appendChild(overlay);

  const anotherBtn = overlay.querySelector('#signSuccessAnotherBtn');
  if (anotherBtn) {
    anotherBtn.addEventListener('click', () => window.location.reload());
  }
}

// ============================================================
// MAIN INIT
// ============================================================
export function initSignPage(config) {
  if (!config || !config.role) {
    console.error('[SignPage] Config.role wajib diisi');
    return null;
  }
  if (ALLOWED_ROLES.indexOf(config.role) === -1) {
    console.error('[SignPage] Role tidak valid:', config.role);
    return null;
  }

  const ROLE = config.role;
  const ROLE_LABEL = config.roleLabel || ROLE;
  const WELCOME_NAME = config.welcomeName || '';
  const WELCOME_EMOJI = config.welcomeEmoji || '🎉';
  const IS_KETUA = (ROLE === 'ketua_pc');

  // ============================================================
  // DOM ELEMENTS
  // ============================================================
  const el = {
    pageLoading: document.getElementById('pageLoading'),
    form: document.getElementById('signForm'),
    pesertaSelect: document.getElementById('pesertaSelect'),
    pesertaHint: document.getElementById('pesertaHint'),
    namaInput: document.getElementById('namaInput'),
    passwordInput: document.getElementById('passwordInput'),
    togglePassBtn: document.getElementById('togglePassBtn'),
    signatureArea: document.getElementById('signatureArea'),
    sigCanvas: document.getElementById('sigCanvas'),
    clearSign: document.getElementById('clearSign'),
    undoSign: document.getElementById('undoSign'),
    submitBtn: document.getElementById('submitBtn'),
    submitText: document.getElementById('submitText'),
    resultMsg: document.getElementById('resultMsg'),
    userInfo: document.getElementById('signPageUserInfo'),
    welcomeBanner: document.getElementById('welcomeBanner'),
    passLiveHint: document.getElementById('passLiveHint'),
  };

  // ============================================================
  // STATE
  // ============================================================
  const state = {
    sigPad: null,
    isSubmitting: false,
    eligibleList: [],
    eligibleByName: {},
    queueList: [],
    statusMap: {},
    lokasiGroups: {},
    passwordVerified: false,
    verifiedPasswordValue: null,
    passwordCheckTimer: null,
    passwordCheckToken: 0,
    resizeHandler: null,
    resizeTimer: null,
    listeners: [],
    mounted: false,
    destroyed: false,
    lastLoadPesertaAt: 0,
    isLoadingPeserta: false,
    loadPesertaPromise: null,
    submitInProgress: false,
    successOverlayShown: false,
  };

  // ============================================================
  // EVENT LISTENER HELPER
  // ============================================================
  function on(element, ev, handler, options) {
    if (!element) return null;
    element.addEventListener(ev, handler, options);
    state.listeners.push({ el: element, ev, handler, options });
    return handler;
  }

  // ============================================================
  // UI HELPERS
  // ============================================================
  function showPage() {
    if (el.pageLoading) {
      el.pageLoading.classList.add('hidden');
      setTimeout(() => {
        try { el.pageLoading?.remove(); } catch (e) { /* silent */ }
      }, 400);
    }
  }

  function showResult(message, type = 'info') {
    if (!el.resultMsg) return;
    const icons = {
      success: 'bi-check-circle-fill',
      danger:  'bi-x-circle-fill',
      warning: 'bi-exclamation-triangle-fill',
      info:    'bi-info-circle-fill',
    };
    const icon = icons[type] || icons.info;
    el.resultMsg.innerHTML = `
      <div class="alert-custom ${type}" role="alert">
        <i class="bi ${icon}" aria-hidden="true"></i>
        <div>${message}</div>
      </div>
    `;
  }

  function clearResult() {
    if (el.resultMsg) el.resultMsg.innerHTML = '';
  }

  function renderUserInfo() {
    if (!el.userInfo) return;
    try {
      loadAuthState();
      const role = getUserRole();
      const userData = getUserData() || {};

      if (role === 'admin' || role === 'superadmin' || role === 'ketua_pac') {
        el.userInfo.className = 'user-info-badge logged';
        el.userInfo.innerHTML = `
          <i class="bi bi-person-check-fill" aria-hidden="true"></i>
          <span>Login: <strong>${escapeHtml(userData.nama || role)}</strong></span>
        `;
      } else {
        el.userInfo.className = 'user-info-badge locked';
        el.userInfo.innerHTML = `
          <i class="bi bi-shield-lock-fill" aria-hidden="true"></i>
          <span>Mode <strong>Password TTD</strong></span>
        `;
      }
    } catch (e) {
      el.userInfo.className = 'user-info-badge locked';
      el.userInfo.innerHTML = `
        <i class="bi bi-shield-lock-fill" aria-hidden="true"></i>
        <span>Mode <strong>Password TTD</strong></span>
      `;
    }
  }

  function renderWelcomeBanner() {
    if (!el.welcomeBanner) return;
    const safeName = (WELCOME_NAME || '').trim();
    const text = safeName
      ? `Sudah siap ${escapeHtml(ROLE_LABEL)} GP Ansor Kabupaten Bantul Sahabat <strong>"${escapeHtml(safeName)}"</strong>,`
      : `Sudah siap ${escapeHtml(ROLE_LABEL)} GP Ansor Kabupaten Bantul,`;

    el.welcomeBanner.innerHTML = `
      <div class="welcome-icon">
        <i class="bi bi-stars" aria-hidden="true"></i>
      </div>
      <div class="welcome-text">
        <strong>${text}</strong><br>
        Selamat datang dan Semoga Selalu dilimpahkan keberkahan. Aamiin ${escapeHtml(WELCOME_EMOJI)}
      </div>
    `;
  }

  // ============================================================
  // SIGNATURE PAD
  // ============================================================
  function initSignaturePad() {
    if (!el.sigCanvas || !el.signatureArea) return;

    if (typeof SignaturePad === 'undefined') {
      showResult('Library tanda tangan tidak tersedia. Cek koneksi internet Anda.', 'danger');
      return;
    }

    if (state.sigPad) {
      try { state.sigPad.off(); } catch (e) { /* silent */ }
      state.sigPad = null;
    }

    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    const rect = el.sigCanvas.getBoundingClientRect();
    const w = Math.max(rect.width, 300);
    const h = SIGNATURE_CANVAS_HEIGHT;

    el.sigCanvas.width = w * ratio;
    el.sigCanvas.height = h * ratio;
    el.sigCanvas.style.width = w + 'px';
    el.sigCanvas.style.height = h + 'px';

    const ctx2d = el.sigCanvas.getContext('2d');
    ctx2d.setTransform(1, 0, 0, 1, 0, 0);
    ctx2d.scale(ratio, ratio);

    state.sigPad = new SignaturePad(el.sigCanvas, {
      backgroundColor: 'rgb(255, 255, 255)',
      penColor: '#0f172a',
      minWidth: 1.5,
      maxWidth: 3,
      throttle: 16,
    });

    state.sigPad.addEventListener('beginStroke', () => {
      el.signatureArea?.classList.add('drawing');
    });

    state.resizeHandler = () => {
      clearTimeout(state.resizeTimer);
      state.resizeTimer = setTimeout(() => {
        if (!state.sigPad || state.destroyed || !el.sigCanvas) return;
        const data = state.sigPad.toData();
        const isEmpty = state.sigPad.isEmpty();

        const newRatio = Math.max(window.devicePixelRatio || 1, 1);
        const newRect = el.sigCanvas.getBoundingClientRect();
        const newW = Math.max(newRect.width, 300);

        el.sigCanvas.width = newW * ratio;
        el.sigCanvas.height = h * newRatio;
        el.sigCanvas.style.width = newW + 'px';
        el.sigCanvas.style.height = h + 'px';

        const newCtx = el.sigCanvas.getContext('2d');
        newCtx.setTransform(1, 0, 0, 1, 0, 0);
        newCtx.scale(newRatio, newRatio);

        state.sigPad.clear();
        if (!isEmpty && Array.isArray(data) && data.length > 0) {
          try {
            state.sigPad.fromData(data);
            el.signatureArea?.classList.add('drawing');
          } catch (e) { /* silent */ }
        }
      }, RESIZE_DEBOUNCE_MS);
    };

    window.addEventListener('resize', state.resizeHandler);
  }

  function resetSignatureLock() {
    state.passwordVerified = false;
    state.verifiedPasswordValue = null;
    el.welcomeBanner?.classList.remove('show');
    el.signatureArea?.classList.add('locked');
    el.submitBtn?.classList.add('locked');
    if (el.submitBtn) el.submitBtn.disabled = true;
  }

  function clearSignatureCanvas() {
    try { state.sigPad?.clear(); } catch (e) { /* silent */ }
    el.signatureArea?.classList.remove('drawing');
  }

  // ============================================================
  // KETUA QUEUE SUMMARY
  // ============================================================
  function renderKetuaQueueSummary() {
    if (!IS_KETUA || state.destroyed) return;

    let summaryEl = document.getElementById('ketuaQueueSummary');
    if (!summaryEl) {
      summaryEl = document.createElement('div');
      summaryEl.id = 'ketuaQueueSummary';
      summaryEl.className = 'mb-3 p-3 rounded-4 border bg-light';
      const anchor = document.getElementById('ketuaQueueAnchor') || el.form;
      if (anchor && anchor.parentNode) {
        anchor.parentNode.insertBefore(summaryEl, anchor.nextSibling);
      }
    }

    if (state.eligibleList.length === 0) {
      summaryEl.innerHTML = `
        <div class="d-flex align-items-center gap-2 text-muted small">
          <i class="bi bi-inbox fs-5 text-secondary" aria-hidden="true"></i>
          <div>
            <strong>Belum ada peserta di antrean Ketua PC.</strong>
            Admin memilih peserta sesuai <strong>Lokasi PKD</strong> terlebih dahulu sebelum TTD Tahap 1 dimulai.
          </div>
        </div>
      `;
      return;
    }

    const lokasiSummary = {};
    state.eligibleList.forEach(p => {
      const loc = getLokasiPKD(p) || 'Tanpa Lokasi PKD';
      lokasiSummary[loc] = (lokasiSummary[loc] || 0) + 1;
    });

    const badgesHtml = Object.keys(lokasiSummary)
      .sort((a, b) => a.localeCompare(b, 'id'))
      .map(loc =>
        `<span class="badge bg-primary-subtle text-primary border border-primary-subtle px-2 py-1">${escapeHtml(loc)}: ${lokasiSummary[loc]}</span>`
      )
      .join('');

    const allNamesHtml = state.eligibleList
      .map((p, i) => `<span class="badge bg-white text-dark border fw-normal py-1 px-2">${i + 1}. ${escapeHtml(getNamaLengkap(p))}</span>`)
      .join('');

    summaryEl.innerHTML = `
      <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
        <div class="fw-bold small text-dark">
          <i class="bi bi-people-fill text-primary me-1" aria-hidden="true"></i>
          Peserta Terpilih Admin (${state.eligibleList.length} orang)
        </div>
        <div class="d-flex flex-wrap gap-1">${badgesHtml}</div>
      </div>
      <div class="d-flex flex-wrap gap-1" style="max-height: 170px; overflow-y: auto;">
        ${allNamesHtml}
      </div>
    `;
  }

  // ============================================================
  // LOAD PESERTA + ALUMNI + QUEUE
  // ============================================================
  async function loadPeserta() {
    if (state.isLoadingPeserta && state.loadPesertaPromise) {
      return state.loadPesertaPromise;
    }

    state.isLoadingPeserta = true;
    state.loadPesertaPromise = (async () => {
      try {
        const [pesertaSettled, alumniSettled, statusSettled, queueSettled] = await Promise.allSettled([
          retryAsync(() => getPesertaList({})),
          retryAsync(() => getAlumniList()),
          retryAsync(() => getSignatureOrderStatus()),
          retryAsync(() => getSignatureQueue()),
        ]);

        if (state.destroyed) return;

        const pesertaRaw = pesertaSettled.status === 'fulfilled' ? extractArray(pesertaSettled.value) : [];
        const alumniRaw  = alumniSettled.status === 'fulfilled'  ? extractArray(alumniSettled.value)  : [];
        const statusRes  = statusSettled.status === 'fulfilled'  ? statusSettled.value : null;
        const queueRes   = queueSettled.status === 'fulfilled'   ? queueSettled.value  : null;

        const rawStatusMap = (statusRes && statusRes.success && statusRes.data && typeof statusRes.data === 'object')
          ? statusRes.data
          : {};
        const statusMap = {};
        Object.keys(rawStatusMap).forEach(k => {
          const nk = normalizeKey(k);
          if (nk) statusMap[nk] = rawStatusMap[k];
        });
        state.statusMap = statusMap;

        const queueList = (queueRes && queueRes.success && Array.isArray(queueRes.data))
          ? queueRes.data
          : extractArray(queueRes);
        state.queueList = queueList;

        const mergedList = [];
        const seenIds = new Set();
        const seenNames = new Set();

        function addToPool(raw, isAlumni) {
          const nama = getNamaLengkap(raw);
          if (!nama) return;
          const id = String(raw.id || raw.peserta_id || '').trim();
          const key = normalizeKey(nama);
          if (id && seenIds.has(id)) return;
          if (seenNames.has(key)) return;

          if (id) seenIds.add(id);
          seenNames.add(key);
          mergedList.push({
            ...raw,
            id,
            nama_lengkap: nama,
            _isAlumni: isAlumni,
          });
        }

        pesertaRaw.forEach(p => addToPool(p, false));
        alumniRaw.forEach(a => addToPool(a, true));

        const queueSet = {};
        queueList.forEach(q => {
          const qNama = getNamaLengkap(q);
          const qId = String((q && (q.peserta_id || q.id)) || '').trim();
          const qn = normalizeKey(qNama);
          if (!qn) return;
          queueSet[qn] = true;

          if (!seenNames.has(qn) && (!qId || !seenIds.has(qId))) {
            if (qId) seenIds.add(qId);
            seenNames.add(qn);
            mergedList.push({
              id: qId,
              nama_lengkap: qNama,
              lokasi_pkd: (q && q.notes) || 'Antrean Admin',
              utusan: '',
              status: 'approved',
              _fromQueue: true,
            });
          }
        });

        const isInQueue = (key, row) => Boolean(queueSet[key] || (row && row._inQueue === true));

        if (IS_KETUA) {
          state.eligibleList = mergedList.filter(p => {
            if (!isPesertaEligiblePool(p)) return false;
            const key = normalizeKey(getNamaLengkap(p));
            if (!key || !isInQueue(key, statusMap[key])) return false;
            const row = statusMap[key] || {};
            return row.ketua_pc !== true;
          });

          state.eligibleByName = {};
          state.lokasiGroups = {};
          state.eligibleList.forEach(p => {
            const nama = getNamaLengkap(p);
            const key = normalizeKey(nama);
            if (key && !state.eligibleByName[key]) state.eligibleByName[key] = p;

            const loc = getLokasiPKD(p) || 'Tidak diketahui';
            if (!state.lokasiGroups[loc]) state.lokasiGroups[loc] = [];
            state.lokasiGroups[loc].push(p);
          });

          renderKetuaQueueSummary();
          state.lastLoadPesertaAt = Date.now();
          return;
        }

        const requiredRoles = REQUIRED_ROLES_BEFORE[ROLE] || [];
        const hasAnyQueue = queueList.length > 0 || Object.values(statusMap).some(r => r && r._inQueue === true);

        state.eligibleList = mergedList.filter(p => {
          if (!isPesertaEligiblePool(p)) return false;
          const key = normalizeKey(getNamaLengkap(p));
          if (!key) return false;

          const row = statusMap[key] || {};
          if (row[ROLE] === true) return false;

          const prereqOk = requiredRoles.every(reqRole => row[reqRole] === true);
          if (!prereqOk) return false;

          if (hasAnyQueue) {
            return isInQueue(key, row);
          }
          return true;
        });

        state.eligibleByName = {};
        state.lokasiGroups = {};

        state.eligibleList.forEach(p => {
          const nama = getNamaLengkap(p);
          const key = normalizeKey(nama);
          if (key && !state.eligibleByName[key]) state.eligibleByName[key] = p;

          const loc = getLokasiPKD(p) || 'Tidak diketahui';
          if (!state.lokasiGroups[loc]) state.lokasiGroups[loc] = [];
          state.lokasiGroups[loc].push(p);
        });

        renderPesertaDropdown();
        if (el.pesertaSelect) el.pesertaSelect.disabled = false;
        state.lastLoadPesertaAt = Date.now();
      } catch (e) {
        console.error('[SignPage] loadPeserta error:', e);
        if (state.destroyed) return;

        state.eligibleList = [];
        state.eligibleByName = {};
        state.lokasiGroups = {};

        if (IS_KETUA) {
          renderKetuaQueueSummary();
        } else if (el.pesertaSelect) {
          el.pesertaSelect.innerHTML = '<option value="">Gagal memuat peserta</option>';
          el.pesertaSelect.disabled = false;
          if (el.pesertaHint) {
            el.pesertaHint.innerHTML = '<i class="bi bi-exclamation-triangle text-danger" aria-hidden="true"></i> Gagal memuat data. Coba refresh halaman.';
          }
        }
      } finally {
        state.isLoadingPeserta = false;
        state.loadPesertaPromise = null;
      }
    })();

    return state.loadPesertaPromise;
  }

  // ============================================================
  // RENDER DROPDOWN
  // ============================================================
  function renderPesertaDropdown() {
    if (IS_KETUA || !el.pesertaSelect) return;

    if (state.eligibleList.length === 0) {
      const empties = {
        sekretaris: '⏳ Menunggu Ketua PC menandatangani peserta antrean',
        instruktur: '⏳ Menunggu Ketua PC & Sekretaris menandatangani',
      };
      el.pesertaSelect.innerHTML = `<option value="">${empties[ROLE] || 'Tidak ada peserta eligible'}</option>`;

      if (el.pesertaHint) {
        const hints = {
          sekretaris: '<i class="bi bi-hourglass-split text-warning" aria-hidden="true"></i> Belum ada peserta siap Anda TTD. Pastikan <strong>Ketua PC</strong> sudah menandatangani.',
          instruktur: '<i class="bi bi-hourglass-split text-warning" aria-hidden="true"></i> Belum ada peserta siap Anda TTD. Pastikan <strong>Ketua PC &amp; Sekretaris</strong> sudah menandatangani.',
        };
        el.pesertaHint.innerHTML = hints[ROLE] || 'Tidak ada peserta eligible.';
      }
      return;
    }

    let html = '<option value="">-- Pilih Peserta --</option>';
    html += `<option value="__ALL__">📋 SEMUA PESERTA SIAP (${state.eligibleList.length} orang)</option>`;

    const lokasiNames = Object.keys(state.lokasiGroups).sort((a, b) => a.localeCompare(b, 'id'));
    if (lokasiNames.length > 1) {
      html += '<optgroup label="📍 Bulk per Lokasi PKD">';
      lokasiNames.forEach(loc => {
        html += `<option value="__LOKASI__:${escapeHtml(loc)}">📍 ${escapeHtml(loc)} (${state.lokasiGroups[loc].length} orang)</option>`;
      });
      html += '</optgroup>';
    }

    html += '<optgroup label="👤 Peserta Individual">';
    const sorted = state.eligibleList.slice().sort((a, b) =>
      getNamaLengkap(a).localeCompare(getNamaLengkap(b), 'id')
    );
    sorted.forEach(p => {
      const nama = getNamaLengkap(p);
      const locLabel = getLokasiPKD(p) || '-';
      html += `<option value="${escapeHtml(nama)}">${escapeHtml(nama)} — ${escapeHtml(locLabel)}</option>`;
    });
    html += '</optgroup>';

    el.pesertaSelect.innerHTML = html;

    if (el.pesertaHint) {
      const hints = {
        sekretaris: `Tersedia <strong>${state.eligibleList.length} peserta</strong> (sudah di-TTD Ketua PC). Pilih untuk TTD.`,
        instruktur: `Tersedia <strong>${state.eligibleList.length} peserta</strong> (sudah di-TTD Ketua PC &amp; Sekretaris). Pilih untuk TTD.`,
      };
      el.pesertaHint.innerHTML = hints[ROLE] || `Tersedia ${state.eligibleList.length} peserta.`;
    }
  }

  // ============================================================
  // PASSWORD VERIFICATION (dengan caching)
  // ============================================================
  function handlePasswordInput() {
    if (!el.passwordInput) return;

    clearTimeout(state.passwordCheckTimer);
    const pwd = el.passwordInput.value;

    if (state.passwordVerified && pwd === state.verifiedPasswordValue) {
      return;
    }

    resetSignatureLock();

    if (el.passLiveHint) {
      el.passLiveHint.className = 'password-hint-live';
      el.passLiveHint.innerHTML = '';
    }

    if (!pwd) return;

    if (el.passLiveHint) {
      el.passLiveHint.className = 'password-hint-live loading show';
      el.passLiveHint.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span> Memeriksa password…';
    }

    const myToken = ++state.passwordCheckToken;

    state.passwordCheckTimer = setTimeout(async () => {
      try {
        const res = await retryAsync(() => verifySignPassword(ROLE, pwd));
        if (myToken !== state.passwordCheckToken || state.destroyed) return;

        if (res && res.success) {
          state.passwordVerified = true;
          state.verifiedPasswordValue = pwd;
          el.welcomeBanner?.classList.add('show');
          el.signatureArea?.classList.remove('locked');
          el.submitBtn?.classList.remove('locked');
          if (el.submitBtn) el.submitBtn.disabled = false;

          if (el.passLiveHint) {
            el.passLiveHint.className = 'password-hint-live success show';
            el.passLiveHint.innerHTML = '<i class="bi bi-check-circle-fill" aria-hidden="true"></i> Password benar — silakan tanda tangan.';
          }

          el.welcomeBanner?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else {
          resetSignatureLock();
          if (el.passLiveHint) {
            el.passLiveHint.className = 'password-hint-live error show';
            el.passLiveHint.innerHTML = '<i class="bi bi-x-circle-fill" aria-hidden="true"></i> Password salah — silakan coba lagi.';
          }
        }
      } catch (e) {
        if (myToken !== state.passwordCheckToken || state.destroyed) return;
        resetSignatureLock();
        if (el.passLiveHint) {
          el.passLiveHint.className = 'password-hint-live error show';
          el.passLiveHint.innerHTML = '<i class="bi bi-exclamation-triangle-fill" aria-hidden="true"></i> Gagal verifikasi: ' + escapeHtml(e.message || 'Error');
        }
      }
    }, PASSWORD_VERIFY_DEBOUNCE_MS);
  }

  // ============================================================
  // HELPER: KOLEKSI TARGET PESERTA
  // ============================================================
  function collectTargetPeserta(filterLokasi) {
    if (filterLokasi) {
      return (state.lokasiGroups[filterLokasi] || []).slice();
    }
    return state.eligibleList.slice();
  }

  function findPesertaByName(nama) {
    const key = normalizeKey(nama);
    if (!key) return null;
    if (state.eligibleByName[key]) return state.eligibleByName[key];
    for (let i = 0; i < state.eligibleList.length; i++) {
      const p = state.eligibleList[i];
      if (normalizeKey(getNamaLengkap(p)) === key) return p;
    }
    return null;
  }

  // ============================================================
  // SUBMIT HANDLER
  // ============================================================
  async function handleSubmit(e) {
    e.preventDefault();
    if (state.isSubmitting || state.submitInProgress || state.destroyed) return;
    if (state.successOverlayShown) return;
    clearResult();

    const pesertaVal = IS_KETUA ? '__ALL__' : (el.pesertaSelect?.value || '').trim();
    const nama = (el.namaInput?.value || '').trim();
    const password = (el.passwordInput?.value || '');

    if (!IS_KETUA && !pesertaVal) {
      showResult('Pilih peserta terlebih dahulu.', 'warning');
      el.pesertaSelect?.focus();
      return;
    }
    if (IS_KETUA && state.eligibleList.length === 0) {
      showResult('Tidak ada peserta dalam antrean yang perlu ditandatangani Ketua PC.', 'warning');
      return;
    }
    if (!nama) {
      showResult('Nama penanda tangan wajib diisi.', 'warning');
      el.namaInput?.focus();
      return;
    }
    if (!password) {
      showResult('Password TTD wajib diisi.', 'warning');
      el.passwordInput?.focus();
      return;
    }
    if (!state.sigPad || state.sigPad.isEmpty()) {
      showResult('Tanda tangan wajib diisi.', 'warning');
      el.signatureArea?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const originalText = el.submitText?.textContent || 'Simpan';

    if (!state.passwordVerified || password !== state.verifiedPasswordValue) {
      if (el.submitText) el.submitText.textContent = 'Memverifikasi…';
      try {
        const vRes = await retryAsync(() => verifySignPassword(ROLE, password));
        if (!vRes || !vRes.success) {
          resetSignatureLock();
          showResult('Password TTD salah. Periksa kembali.', 'danger');
          if (el.submitText) el.submitText.textContent = originalText;
          return;
        }
        state.passwordVerified = true;
        state.verifiedPasswordValue = password;
      } catch (err) {
        resetSignatureLock();
        showResult('Gagal verifikasi password: ' + escapeHtml(err.message || 'Error'), 'danger');
        if (el.submitText) el.submitText.textContent = originalText;
        return;
      }
    }

    let mode = 'single';
    let targetLabel = pesertaVal;
    let filterLokasi = null;
    let targetPeserta = [];

    if (IS_KETUA || pesertaVal === '__ALL__') {
      mode = 'bulk';
      targetPeserta = collectTargetPeserta(null);
      targetLabel = `SEMUA PESERTA SIAP (${targetPeserta.length} orang)`;
    } else if (pesertaVal.indexOf('__LOKASI__:') === 0) {
      mode = 'bulk';
      filterLokasi = pesertaVal.slice('__LOKASI__:'.length);
      targetPeserta = collectTargetPeserta(filterLokasi);
      targetLabel = `SEMUA PESERTA LOKASI ${filterLokasi} (${targetPeserta.length} orang)`;

      if (targetPeserta.length === 0) {
        showResult('Lokasi PKD tidak ditemukan di daftar eligible. Refresh halaman.', 'warning');
        return;
      }
    }

    if (mode === 'bulk' && targetPeserta.length === 0) {
      showResult('Tidak ada peserta yang valid untuk ditandatangani. Refresh halaman dan coba lagi.', 'warning');
      return;
    }

    if (mode === 'bulk') {
      const count = targetPeserta.length;
      let confirmMsg = `⚠️ KONFIRMASI TANDA TANGAN ${ROLE_LABEL.toUpperCase()}\n\n`;
      confirmMsg += `Anda akan menandatangani:\n${targetLabel}\n\n`;
      confirmMsg += `Tanda tangan & password Anda akan diterapkan untuk peserta tersebut.`;

      if (count >= BULK_CONFIRM_THRESHOLD) {
        confirmMsg += `\n\n⚠️ PERHATIAN: ${count} peserta sekaligus. Pastikan data sudah benar.`;
      }

      if (!confirm(confirmMsg)) return;
    }

    state.isSubmitting = true;
    state.submitInProgress = true;
    if (el.submitBtn) el.submitBtn.disabled = true;
    if (el.submitText) {
      el.submitText.textContent = mode === 'bulk' ? 'Memproses TTD…' : 'Menyimpan…';
    }

    try {
      let signatureDataURL;
      try {
        signatureDataURL = state.sigPad.toDataURL('image/jpeg', 0.3);
      } catch (err) {
        signatureDataURL = state.sigPad.toDataURL('image/png');
      }
      if (!signatureDataURL || signatureDataURL.indexOf('data:image/') !== 0) {
        throw new Error('Gagal memproses tanda tangan.');
      }

      let res;

      if (mode === 'bulk') {
        const pesertaNames = targetPeserta.map(p => getNamaLengkap(p)).filter(Boolean);
        const pesertaIds = targetPeserta.map(p => p.id).filter(Boolean).map(String);

        res = await retryAsync(() => bulkSignForRole(
          ROLE,
          nama,
          signatureDataURL,
          password,
          filterLokasi,
          'Verifikasi sertifikat PKD',
          pesertaNames,
          pesertaIds
        ));

        const isBulkFailed = !res || !res.success;
        if (isBulkFailed) {
          const errMsg = String((res && res.error) || '').toLowerCase();
          const shouldFallback = errMsg.includes('kosong') ||
                                 errMsg.includes('tidak ada') ||
                                 errMsg.includes('empty') ||
                                 errMsg.includes('not found');

          if (shouldFallback) {
            console.warn('[SignPage] Bulk sign gagal, mencoba fallback per-peserta...');
            let successCount = 0;
            let lastError = null;

            for (let i = 0; i < targetPeserta.length; i++) {
              if (state.destroyed) break;
              const p = targetPeserta[i];
              const pName = getNamaLengkap(p);
              try {
                const singleRes = await submitDigitalSignature(
                  ROLE,
                  nama,
                  signatureDataURL,
                  password,
                  pName,
                  'Verifikasi sertifikat PKD',
                  p.id ? String(p.id) : ''
                );
                if (singleRes && singleRes.success) {
                  successCount++;
                } else {
                  lastError = (singleRes && singleRes.error) || 'Gagal';
                }
              } catch (err) {
                lastError = err.message || 'Error';
              }
            }

            if (successCount > 0) {
              res = { success: true, count: successCount, _fallback: true, _total: targetPeserta.length };
            } else {
              throw new Error(lastError || 'Semua fallback gagal');
            }
          }
        }
      } else {
        const matchedPeserta = findPesertaByName(pesertaVal);
        if (!matchedPeserta) {
          throw new Error('Peserta tidak ditemukan dalam daftar eligible. Refresh halaman.');
        }
        const pesertaId = matchedPeserta.id ? String(matchedPeserta.id) : '';
        res = await retryAsync(() => submitDigitalSignature(
          ROLE,
          nama,
          signatureDataURL,
          password,
          getNamaLengkap(matchedPeserta),
          'Verifikasi sertifikat PKD',
          pesertaId
        ));
      }

      if (res && res.success) {
        const processedCount = Number(
          res.count || res.data?.count || (mode === 'bulk' ? targetPeserta.length : 1)
        );
        const isFallback = Boolean(res._fallback);

        let displayNama;
        if (mode === 'bulk') {
          displayNama = processedCount === 1
            ? getNamaLengkap(targetPeserta[0]) || 'peserta'
            : `${processedCount} peserta`;
        } else {
          displayNama = pesertaVal;
        }

        const next = NEXT_ROLE_MAP[ROLE] || null;

        // ✅ Tampilkan overlay BERHASIL besar — TIDAK redirect
        state.successOverlayShown = true;
        showSignSuccessState({
          roleLabel: ROLE_LABEL,
          pesertaNama: displayNama,
          count: processedCount,
          isBulk: mode === 'bulk',
          isFallback,
          nextRole: next ? next.label : null,
          nextUrl: next ? next.url : null,
        });

        showToast(
          mode === 'bulk'
            ? `Berhasil TTD ${processedCount} peserta`
            : `Tanda tangan ${ROLE_LABEL} berhasil`,
          'success'
        );

        clearSignatureCanvas();
        resetSignatureLock();

        if (el.passLiveHint) {
          el.passLiveHint.className = 'password-hint-live';
          el.passLiveHint.innerHTML = '';
        }
        clearTimeout(state.passwordCheckTimer);

        if (el.passwordInput) el.passwordInput.value = '';
        if (el.pesertaSelect) el.pesertaSelect.value = '';

        // Refresh data di background (non-blocking)
        loadPeserta().catch(() => { /* silent */ });
      } else {
        throw new Error((res && res.error) || 'Gagal menyimpan tanda tangan.');
      }
    } catch (err) {
      console.error('[SignPage] Submit error:', err);
      const msg = err.message || 'Terjadi kesalahan.';
      const low = msg.toLowerCase();

      if (low.includes('password')) {
        resetSignatureLock();
        showResult('Password TTD salah. Periksa kembali password Anda.', 'danger');
      } else if (
        low.includes('kosong') ||
        low.includes('tidak ada') ||
        low.includes('belum') ||
        low.includes('empty')
      ) {
        showResult(
          escapeHtml(msg) + '<br><small>Coba refresh halaman untuk memuat ulang daftar peserta.</small>',
          'warning'
        );
      } else if (
        low.includes('tunggu') ||
        low.includes('ketua') ||
        low.includes('sekretaris') ||
        low.includes('sudah') ||
        low.includes('urutan') ||
        low.includes('prasyarat')
      ) {
        showResult(escapeHtml(msg), 'warning');
      } else {
        showResult('Gagal: ' + escapeHtml(msg), 'danger');
      }
      showToast('Gagal menyimpan tanda tangan', 'error');
    } finally {
      state.isSubmitting = false;
      state.submitInProgress = false;
      if (el.submitBtn) el.submitBtn.disabled = !state.passwordVerified || state.successOverlayShown;
      if (el.submitText) el.submitText.textContent = originalText;
    }
  }

  // ============================================================
  // EVENT BINDING
  // ============================================================
  function bindEvents() {
    on(el.togglePassBtn, 'click', () => {
      if (!el.passwordInput) return;
      const isPassword = el.passwordInput.type === 'password';
      el.passwordInput.type = isPassword ? 'text' : 'password';
      const icon = el.togglePassBtn.querySelector('i');
      if (icon) icon.className = isPassword ? 'bi bi-eye-slash' : 'bi bi-eye';
      el.togglePassBtn.setAttribute('aria-label', isPassword ? 'Sembunyikan password' : 'Tampilkan password');
    });

    on(el.clearSign, 'click', () => {
      clearSignatureCanvas();
    });

    on(el.undoSign, 'click', () => {
      if (!state.sigPad) return;
      const data = state.sigPad.toData();
      if (Array.isArray(data) && data.length > 0) {
        data.pop();
        state.sigPad.fromData(data);
        if (state.sigPad.isEmpty()) {
          el.signatureArea?.classList.remove('drawing');
        }
      }
    });

    on(el.passwordInput, 'input', handlePasswordInput);
    on(el.form, 'submit', handleSubmit);

    const refreshBtn = document.getElementById('refreshPesertaBtn');
    if (refreshBtn) {
      on(refreshBtn, 'click', async () => {
        if (state.isLoadingPeserta) return;
        showResult('Memuat ulang daftar peserta...', 'info');
        await loadPeserta();
        clearResult();
        showToast('Daftar peserta diperbarui', 'success');
      });
    }
  }

  // ============================================================
  // DESTROY
  // ============================================================
  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;

    clearTimeout(state.passwordCheckTimer);
    clearTimeout(state.resizeTimer);

    if (state.resizeHandler) {
      window.removeEventListener('resize', state.resizeHandler);
      state.resizeHandler = null;
    }

    if (state.sigPad) {
      try { state.sigPad.off(); } catch (e) { /* silent */ }
      state.sigPad = null;
    }

    state.listeners.forEach(({ el: element, ev, handler, options }) => {
      try { element.removeEventListener(ev, handler, options); } catch (e) { /* silent */ }
    });
    state.listeners.length = 0;

    state.isLoadingPeserta = false;
    state.loadPesertaPromise = null;
  }

  // ============================================================
  // BOOT
  // ============================================================
  (async function boot() {
    if (state.mounted) return;
    state.mounted = true;

    resetSignatureLock();
    renderUserInfo();
    renderWelcomeBanner();

    try {
      const userData = getUserData() || {};
      if (userData.nama && el.namaInput && !el.namaInput.value) {
        el.namaInput.value = userData.nama;
      }
    } catch (e) { /* silent */ }

    initSignaturePad();
    bindEvents();
    await loadPeserta();
    showPage();

    window.addEventListener('beforeunload', destroy, { once: true });
  })();

  return { destroy };
}

console.log(
  '%c Sign Page Shared v31.0.0 — Success Overlay (No Redirect) ✅ ',
  'background:#16a34a;color:#fff;padding:2px 6px;border-radius:4px;font-weight:600;'
);