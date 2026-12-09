// ============================================================
// js/components/sign-page.js — v28.5.0 FULL FIX + QUEUE KETUA PC
// Urutan wajib TTD bertingkat: Ketua PC -> Sekretaris -> Instruktur
// ============================================================

import {
  showToast,
  escapeHtml,
  getUserRole,
  getUserData,
  loadAuthState,
  getPesertaList,
  submitDigitalSignature,
  bulkSignForRole,
  getSignatureOrderStatus,
  verifySignPassword,
  getSignatureQueue,
} from '../core/api.js';

const PASSWORD_VERIFY_DEBOUNCE_MS = 600;
const RESIZE_DEBOUNCE_MS = 200;
const SIGNATURE_CANVAS_HEIGHT = 200;
const BULK_CONFIRM_THRESHOLD = 50;

const ALLOWED_ROLES = ['ketua_pc', 'sekretaris', 'instruktur'];

const REQUIRED_ROLES_BEFORE = {
  ketua_pc:   [],
  sekretaris: ['ketua_pc'],
  instruktur: ['ketua_pc', 'sekretaris'],
};

function normalizeKey(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function getLokasiPKD(p) {
  return String((p && (p.lokasi_pkd || p.utusan)) || '').trim();
}

function isPesertaActive(p) {
  const st = String((p && p.status) || '').toLowerCase().trim();
  return st === 'approved' || st === 'active' || st === '';
}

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

  const state = {
    sigPad: null,
    isSubmitting: false,
    eligibleList: [],
    eligibleByName: {},
    queueList: [],
    statusMap: {},
    lokasiGroups: {},
    passwordVerified: false,
    passwordCheckTimer: null,
    passwordCheckToken: 0,
    resizeHandler: null,
    resizeTimer: null,
    listeners: [],
    mounted: false,
    destroyed: false,
  };

  function on(element, ev, handler, options) {
    if (!element) return null;
    element.addEventListener(ev, handler, options);
    state.listeners.push({ el: element, ev, handler, options });
    return handler;
  }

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
      <div class="alert-custom ${type}">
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

      if (role === 'admin' || role === 'ketua_pac') {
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

        el.sigCanvas.width = newW * newRatio;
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
    el.welcomeBanner?.classList.remove('show');
    el.signatureArea?.classList.add('locked');
    el.submitBtn?.classList.add('locked');
    if (el.submitBtn) el.submitBtn.disabled = true;
  }

  function clearSignatureCanvas() {
    try { state.sigPad?.clear(); } catch (e) { /* silent */ }
    el.signatureArea?.classList.remove('drawing');
  }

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

    const namesPreview = state.eligibleList
      .slice(0, 8)
      .map(p => `<span class="badge bg-white text-dark border fw-normal">${escapeHtml(p.nama_lengkap)}</span>`)
      .join('');

    const remainingCount = Math.max(0, state.eligibleList.length - 8);

    summaryEl.innerHTML = `
      <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
        <div class="fw-bold small text-dark">
          <i class="bi bi-people-fill text-primary me-1" aria-hidden="true"></i>
          Peserta Terpilih Admin (${state.eligibleList.length} orang)
        </div>
        <div class="d-flex flex-wrap gap-1">${badgesHtml}</div>
      </div>
      <div class="d-flex flex-wrap gap-1">
        ${namesPreview}
        ${remainingCount > 0 ? `<span class="badge bg-secondary-subtle text-secondary">+${remainingCount} peserta lainnya</span>` : ''}
      </div>
    `;
  }

  async function loadPeserta() {
    try {
      const [pesertaRes, statusRes, queueRes] = await Promise.all([
        getPesertaList({ status: 'approved' }),
        getSignatureOrderStatus(),
        getSignatureQueue(),
      ]);

      const list = (pesertaRes && Array.isArray(pesertaRes.data))
        ? pesertaRes.data
        : (Array.isArray(pesertaRes) ? pesertaRes : []);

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
        : [];
      state.queueList = queueList;

      const queueSet = {};
      queueList.forEach(q => {
        const qn = normalizeKey(q && q.peserta_nama);
        if (qn) queueSet[qn] = true;
      });

      const isInQueue = (key, row) => Boolean(queueSet[key] || (row && row._inQueue === true));

      if (IS_KETUA) {
        // Ketua PC hanya memproses peserta yang sudah dipilih admin ke queue & belum di-TTD Ketua PC
        state.eligibleList = list.filter(p => {
          if (!isPesertaActive(p)) return false;
          const key = normalizeKey(p.nama_lengkap);
          if (!key || !isInQueue(key, statusMap[key])) return false;
          const row = statusMap[key] || {};
          return row.ketua_pc !== true;
        });

        state.eligibleByName = {};
        state.eligibleList.forEach(p => {
          const key = normalizeKey(p.nama_lengkap);
          if (key && !state.eligibleByName[key]) state.eligibleByName[key] = p;
        });

        renderKetuaQueueSummary();
        return;
      }

      // Sekretaris & Instruktur: wajib mengikuti urutan bertingkat (ketua_pc -> sekretaris -> instruktur)
      const requiredRoles = REQUIRED_ROLES_BEFORE[ROLE] || [];
      const hasAnyQueue = queueList.length > 0 || Object.values(statusMap).some(r => r && r._inQueue === true);

      state.eligibleList = list.filter(p => {
        if (!isPesertaActive(p)) return false;
        const key = normalizeKey(p.nama_lengkap);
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
        const key = normalizeKey(p.nama_lengkap);
        if (key && !state.eligibleByName[key]) state.eligibleByName[key] = p;

        const loc = getLokasiPKD(p) || 'Tidak diketahui';
        if (!state.lokasiGroups[loc]) state.lokasiGroups[loc] = [];
        state.lokasiGroups[loc].push(p);
      });

      renderPesertaDropdown();
      if (el.pesertaSelect) el.pesertaSelect.disabled = false;
    } catch (e) {
      console.error('[SignPage] loadPeserta error:', e);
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
    }
  }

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
      String(a.nama_lengkap || '').localeCompare(String(b.nama_lengkap || ''), 'id')
    );
    sorted.forEach(p => {
      const locLabel = getLokasiPKD(p) || '-';
      html += `<option value="${escapeHtml(p.nama_lengkap)}">${escapeHtml(p.nama_lengkap)} — ${escapeHtml(locLabel)}</option>`;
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

  function handlePasswordInput() {
    if (!el.passwordInput) return;

    clearTimeout(state.passwordCheckTimer);
    const pwd = el.passwordInput.value;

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
        const res = await verifySignPassword(ROLE, pwd);
        if (myToken !== state.passwordCheckToken || state.destroyed) return;

        if (res && res.success) {
          state.passwordVerified = true;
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

  async function handleSubmit(e) {
    e.preventDefault();
    if (state.isSubmitting || state.destroyed) return;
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

    if (!state.passwordVerified) {
      if (el.submitText) el.submitText.textContent = 'Memverifikasi…';
      try {
        const vRes = await verifySignPassword(ROLE, password);
        if (!vRes || !vRes.success) {
          resetSignatureLock();
          showResult('Password TTD salah. Periksa kembali.', 'danger');
          if (el.submitText) el.submitText.textContent = originalText;
          return;
        }
        state.passwordVerified = true;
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

    if (IS_KETUA || pesertaVal === '__ALL__') {
      mode = 'bulk';
      targetLabel = `SEMUA PESERTA SIAP (${state.eligibleList.length} orang)`;
    } else if (pesertaVal.indexOf('__LOKASI__:') === 0) {
      mode = 'bulk';
      filterLokasi = pesertaVal.slice('__LOKASI__:'.length);
      const cnt = (state.lokasiGroups[filterLokasi] || []).length;
      targetLabel = `SEMUA PESERTA LOKASI ${filterLokasi} (${cnt} orang)`;

      if (cnt === 0) {
        showResult('Lokasi PKD tidak ditemukan di daftar eligible. Refresh halaman.', 'warning');
        return;
      }
    }

    if (mode === 'bulk') {
      const count = filterLokasi
        ? (state.lokasiGroups[filterLokasi] || []).length
        : state.eligibleList.length;

      let confirmMsg = `⚠️ KONFIRMASI TANDA TANGAN ${ROLE_LABEL.toUpperCase()}\n\n`;
      confirmMsg += `Anda akan menandatangani:\n${targetLabel}\n\n`;
      confirmMsg += `Tanda tangan & password Anda akan diterapkan untuk peserta tersebut.`;

      if (count >= BULK_CONFIRM_THRESHOLD) {
        confirmMsg += `\n\n⚠️ PERHATIAN: ${count} peserta sekaligus. Pastikan data sudah benar.`;
      }

      if (!confirm(confirmMsg)) return;
    }

    state.isSubmitting = true;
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
        res = await bulkSignForRole(
          ROLE,
          nama,
          signatureDataURL,
          password,
          filterLokasi,
          'Verifikasi sertifikat PKD'
        );
      } else {
        const matchedPeserta = state.eligibleByName[normalizeKey(pesertaVal)] || null;
        const pesertaId = matchedPeserta && matchedPeserta.id ? String(matchedPeserta.id) : '';
        res = await submitDigitalSignature(
          ROLE,
          nama,
          signatureDataURL,
          password,
          pesertaVal,
          'Verifikasi sertifikat PKD',
          pesertaId
        );
      }

      if (res && res.success) {
        const processedCount = Number(res.count || (mode === 'bulk' ? state.eligibleList.length : 1));
        if (mode === 'bulk') {
          const nextInfo = IS_KETUA
            ? 'Selanjutnya peserta siap ditandatangani oleh <strong>Sekretaris</strong> lalu <strong>Instruktur</strong>.'
            : (ROLE === 'sekretaris'
              ? 'Selanjutnya peserta siap ditandatangani oleh <strong>Instruktur</strong>.'
              : 'Seluruh tanda tangan bertingkat peserta telah lengkap.');

          showResult(
            `✅ <strong>Berhasil!</strong> TTD <strong>${escapeHtml(ROLE_LABEL)}</strong> tersimpan untuk <strong>${processedCount} peserta</strong>.<br>` +
            `<small>${nextInfo}</small>`,
            'success'
          );
          showToast(`Berhasil TTD ${processedCount} peserta`, 'success');
        } else {
          const nextStepMsg = ROLE === 'ketua_pc'
            ? 'Lanjutkan ke <strong>Sekretaris</strong> lalu <strong>Instruktur</strong>.'
            : (ROLE === 'sekretaris'
              ? 'Lanjutkan ke <strong>Instruktur</strong>.'
              : 'Sertifikat peserta siap diproses.');

          showResult(
            `✅ Tanda tangan <strong>${escapeHtml(ROLE_LABEL)}</strong> berhasil disimpan untuk "<strong>${escapeHtml(pesertaVal)}</strong>".<br>` +
            `<small>${nextStepMsg}</small>`,
            'success'
          );
          showToast(`Tanda tangan ${ROLE_LABEL} berhasil`, 'success');
        }

        clearSignatureCanvas();
        resetSignatureLock();

        if (el.passLiveHint) {
          el.passLiveHint.className = 'password-hint-live';
          el.passLiveHint.innerHTML = '';
        }
        clearTimeout(state.passwordCheckTimer);

        if (el.passwordInput) el.passwordInput.value = '';
        if (el.pesertaSelect) el.pesertaSelect.value = '';

        window.scrollTo({ top: 0, behavior: 'smooth' });
        await loadPeserta();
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
        low.includes('tunggu') ||
        low.includes('ketua') ||
        low.includes('sekretaris') ||
        low.includes('sudah') ||
        low.includes('urutan')
      ) {
        showResult(escapeHtml(msg), 'warning');
      } else {
        showResult('Gagal: ' + escapeHtml(msg), 'danger');
      }
      showToast('Gagal menyimpan tanda tangan', 'error');
    } finally {
      state.isSubmitting = false;
      if (el.submitBtn) el.submitBtn.disabled = !state.passwordVerified;
      if (el.submitText) el.submitText.textContent = originalText;
    }
  }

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
  }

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
  }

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
  '%c Sign Page Shared v28.5.0 — Full Fix + Queue Ketua PC Ready ',
  'background:#2563eb;color:#fff;padding:2px 6px;border-radius:4px;font-weight:600;'
);