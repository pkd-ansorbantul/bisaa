// ============================================================
// js/core/api.js — v30.1.4 FULL FIX (GAS Compatible + queueAddDirect)
// ============================================================
// ✅ Semua menu berfungsi tanpa error (kompatibel penuh v30.1.3)
// ✅ FIX: Respons server kosong tidak disamarkan sebagai { success: true, data: [] }
// ✅ FIX: getBootstrapData(timeoutMs) & getPublicBootstrap(timeoutMs) meneruskan timeout
// ✅ FIX: deleteSkriningResponse(idOrPayload) mendukung scalar id atau { id, _rowIndex }
// ✅ FIX: fetchWithCache() tidak meng-cache respons error
// ✅ FIX: guardPublicAccess() mendukung res.enabled & res.data.enabled
// ✅ FIX: getSignatureOrderStatus() & getSignatureFullByPeserta() meneruskan error server
// ✅ FIX: callApi() aman jika activeUrl sudah mengandung query string
// ✅ KEEP: SignatureQueue (Batch 10 + Progress + Budget Guard + notFound-aware)
// ✅ KEEP: Circuit breaker, retry, dedup GET, seluruh export v30.1.3
// ============================================================

import {
  SCRIPT_URL, BASE_PATH, APP_VERSION, DEFAULT_TIMEOUT_MS,
  HEALTH_TIMEOUT_MS, MAX_RETRY, CACHE_PREFIX, AUTH_STORAGE_KEY,
  LOGIN_PATH, isOnline, isScriptUrlValid, getActiveScriptUrl,
} from './config.js';

// ============================================================
// STATE GLOBAL
// ============================================================
let userRole = null;
let userData = {};

const pendingRequests = new Map();
const DEDUP_WINDOW_MS = 500;

const ALLOWED_SIGN_ROLES = ['ketua_pc', 'sekretaris', 'instruktur'];

const TTD_TIMEOUT_MS   = 25000;
const QUEUE_TIMEOUT_MS = 25000;
const BULK_TIMEOUT_MS  = 25000;

// ============================================================
// CIRCUIT BREAKER
// ============================================================
const _circuit = {
  failures: 0, openedAt: 0, successSinceOpen: 0, lastFailureType: null,
  THRESHOLD: 4, COOLDOWN_MS: 15000, HALF_OPEN_SUCCESS: 2,
};

function _isCircuitOpen() {
  if (_circuit.failures < _circuit.THRESHOLD) return false;
  const elapsed = Date.now() - _circuit.openedAt;
  if (elapsed > _circuit.COOLDOWN_MS) return false;
  return true;
}

function _recordSuccess() {
  if (_circuit.failures > 0) {
    _circuit.successSinceOpen++;
    if (_circuit.successSinceOpen >= _circuit.HALF_OPEN_SUCCESS) {
      _circuit.failures = 0; _circuit.openedAt = 0;
      _circuit.successSinceOpen = 0; _circuit.lastFailureType = null;
    }
  }
}

function _recordFailure(errorType) {
  const isBreakable = errorType === 'cors' || errorType === 'network' || errorType === 'timeout';
  if (!isBreakable) return;
  _circuit.failures++;
  _circuit.lastFailureType = errorType;
  _circuit.successSinceOpen = 0;
  if (_circuit.failures >= _circuit.THRESHOLD && _circuit.openedAt === 0) {
    _circuit.openedAt = Date.now();
  }
}

export function getCircuitState() {
  const isOpen = _isCircuitOpen();
  const remainingMs = isOpen
    ? Math.max(0, _circuit.COOLDOWN_MS - (Date.now() - _circuit.openedAt))
    : 0;
  return {
    isOpen, failures: _circuit.failures, remainingMs,
    cooldownMs: _circuit.COOLDOWN_MS, threshold: _circuit.THRESHOLD,
    lastFailureType: _circuit.lastFailureType,
  };
}

export function resetCircuit() {
  _circuit.failures = 0; _circuit.openedAt = 0;
  _circuit.successSinceOpen = 0; _circuit.lastFailureType = null;
}

function _classifyError(message) {
  const msg = String(message || '').toLowerCase();
  if (msg.includes('failed to fetch') || msg.includes('cors') || msg.includes('access-control')) return 'cors';
  if (msg.includes('network') || msg.includes('err_failed') || msg.includes('err_network')) return 'network';
  if (msg.includes('timeout') || msg.includes('abort')) return 'timeout';
  return 'other';
}

// ============================================================
// UTILITAS EXPORTED
// ============================================================
export function escapeHtml(unsafe) {
  if (unsafe == null) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function normalizeResult(res) {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  if (res.data && Array.isArray(res.data.data)) return res.data.data;
  if (Array.isArray(res.data)) return res.data;
  return [];
}

export function normalizeObject(res, fallback = null) {
  if (res === null || res === undefined) return fallback;
  if (Array.isArray(res)) return res[0] || fallback;
  if (typeof res === 'object') {
    if (res.success === false) return fallback;
    if (res.data !== undefined) {
      if (res.data && typeof res.data === 'object' && res.data.data !== undefined) {
        return res.data.data || fallback;
      }
      return res.data;
    }
    return res;
  }
  return fallback;
}

export function extractId(result) {
  if (!result) return null;
  const candidates = [
    result.id, result.pesertaId, result.newId, result.rowIndex,
    result.data?.id, result.data?.pesertaId, result.data?.newId,
    result.data?.rowIndex, result.data?.data?.id,
    result.data?.data?.pesertaId, result.result?.id,
  ];
  for (const c of candidates) {
    if (c !== undefined && c !== null && c !== '' && c !== 0) return c;
  }
  return null;
}

function toParams(arg, key) {
  if (arg === undefined || arg === null) return {};
  if (typeof arg === 'object' && !Array.isArray(arg)) return { ...arg };
  if (key) { const o = {}; o[key] = arg; return o; }
  return {};
}

function shouldJsonSerialize(v) {
  if (v === null || v === undefined) return false;
  if (typeof v !== 'object') return false;
  if (v instanceof Date) return false;
  if (typeof Blob !== 'undefined' && v instanceof Blob) return false;
  if (typeof File !== 'undefined' && v instanceof File) return false;
  if (typeof FormData !== 'undefined' && v instanceof FormData) return false;
  if (typeof ArrayBuffer !== 'undefined' && v instanceof ArrayBuffer) return false;
  return true;
}

// ============================================================
// SAFE STORAGE
// ============================================================
const _memoryStore = new Map();

function safeLocalGet(key) {
  try { const v = localStorage.getItem(key); if (v !== null) return v; } catch (e) {}
  return _memoryStore.get('L:' + key) || null;
}
function safeLocalSet(key, value) {
  try { localStorage.setItem(key, value); _memoryStore.delete('L:' + key); return true; }
  catch (e) { _memoryStore.set('L:' + key, value); return false; }
}
function safeLocalRemove(key) {
  try { localStorage.removeItem(key); } catch (e) {}
  _memoryStore.delete('L:' + key);
}
function safeSessionGet(key) {
  try { const v = sessionStorage.getItem(key); if (v !== null) return v; } catch (e) {}
  return _memoryStore.get('S:' + key) || null;
}
function safeSessionSet(key, value) {
  try { sessionStorage.setItem(key, value); _memoryStore.delete('S:' + key); return true; }
  catch (e) { _memoryStore.set('S:' + key, value); return false; }
}
function safeSessionRemove(key) {
  try { sessionStorage.removeItem(key); } catch (e) {}
  _memoryStore.delete('S:' + key);
}

// ============================================================
// TOAST
// ============================================================
export function showToast(message, type = 'success') {
  let toastEl = document.getElementById('apiToast');
  if (!toastEl) {
    if (typeof bootstrap === 'undefined' || !bootstrap.Toast) {
      console.log(`[Toast/${type}]`, message);
      return;
    }
    const container = document.createElement('div');
    container.className = 'toast-container position-fixed top-0 end-0 p-3';
    container.id = 'apiToastContainer';
    container.style.zIndex = '99999';
    container.innerHTML = `
      <div id="apiToast" class="toast border-0 shadow-lg" role="alert" data-bs-delay="3000">
        <div class="toast-header bg-white border-0">
          <i class="bi me-2" id="apiToastIcon"></i>
          <strong class="me-auto" id="apiToastTitle">Berhasil</strong>
          <button type="button" class="btn-close" data-bs-dismiss="toast" aria-label="Tutup"></button>
        </div>
        <div class="toast-body" id="apiToastMessage"></div>
      </div>
    `;
    document.body.appendChild(container);
    toastEl = document.getElementById('apiToast');
  }
  const msgEl = document.getElementById('apiToastMessage');
  const icon = document.getElementById('apiToastIcon');
  const title = document.getElementById('apiToastTitle');
  if (msgEl) msgEl.innerText = String(message ?? '');
  const icons = {
    success: { cls: 'bi-check-circle-fill text-success', title: 'Berhasil' },
    error:   { cls: 'bi-x-circle-fill text-danger', title: 'Gagal' },
    warning: { cls: 'bi-exclamation-triangle-fill text-warning', title: 'Peringatan' },
    info:    { cls: 'bi-info-circle-fill text-primary', title: 'Info' },
  };
  const cfg = icons[type] || icons.info;
  if (icon) icon.className = `bi ${cfg.cls}`;
  if (title) title.innerText = cfg.title;
  if (toastEl && typeof bootstrap !== 'undefined' && bootstrap.Toast) {
    try { bootstrap.Toast.getOrCreateInstance(toastEl).show(); }
    catch (e) { console.log(`[Toast/${type}]`, message); }
  }
}

// ============================================================
// AUTH STATE
// ============================================================
export function getUserRole() { return userRole; }
export function getUserData() { return userData; }
export function setUserRole(role) { userRole = role; }
export function setUserData(data) { userData = data || {}; }

export function persistAuthState() {
  const state = { role: userRole, data: userData };
  const serialized = JSON.stringify(state);
  safeSessionSet(AUTH_STORAGE_KEY, serialized);
  safeLocalSet(AUTH_STORAGE_KEY, serialized);
}

export function loadAuthState() {
  let serialized = safeSessionGet(AUTH_STORAGE_KEY);
  if (!serialized) serialized = safeLocalGet(AUTH_STORAGE_KEY);
  if (serialized) {
    try {
      const state = JSON.parse(serialized);
      userRole = state.role || null;
      userData = state.data || {};
    } catch (e) { userRole = null; userData = {}; }
  }
  try { updateNavbarMenu(); } catch (e) {}
  return { role: userRole, data: userData };
}

export function logout() {
  userRole = null; userData = {};
  safeSessionRemove(AUTH_STORAGE_KEY);
  safeLocalRemove(AUTH_STORAGE_KEY);
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith(CACHE_PREFIX) || key.startsWith('pkd_member_cache_'))) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach(k => safeLocalRemove(k));
  } catch (e) {}
  safeSessionRemove('pkd_filter_lokasi');
  safeSessionRemove('pkd_filter_angkatan');
  window.location.href = BASE_PATH + 'index.html';
}

// ============================================================
// NAVBAR
// ============================================================
export function updateNavbarMenu() {
  const menu = document.getElementById('navbarUserMenu');
  if (!menu) return;
  let html = '';
  const isAdmin = userRole === 'admin' || userRole === 'superadmin';

  if (isAdmin) {
    html = `
      <span class="badge bg-light text-dark px-3 py-2 rounded-pill me-2">
        <i class="bi bi-shield-fill me-1"></i>Admin
      </span>
      <div class="dropdown">
        <button class="btn btn-outline-primary rounded-pill px-4 dropdown-toggle" type="button" data-bs-toggle="dropdown">
          <i class="bi bi-person-circle me-1"></i> ${escapeHtml(userData.nama || 'Admin')}
        </button>
        <ul class="dropdown-menu dropdown-menu-end">
          <li><a class="dropdown-item" href="${BASE_PATH}app.html#/admin/dashboard">
            <i class="bi bi-gear-wide me-2"></i>Dashboard
          </a></li>
          <li><hr class="dropdown-divider"></li>
          <li><button class="dropdown-item" id="apiLogoutBtn" type="button">
            <i class="bi bi-box-arrow-right me-2"></i>Logout
          </button></li>
        </ul>
      </div>`;
  } else if (userRole === 'ketua_pac') {
    html = `<span class="badge bg-light text-dark px-3 py-2 rounded-pill me-2"><i class="bi bi-person-badge me-1"></i>Ketua PAC</span>
      <div class="dropdown"><button class="btn btn-outline-primary rounded-pill px-4 dropdown-toggle" type="button" data-bs-toggle="dropdown"><i class="bi bi-person-circle me-1"></i> ${escapeHtml(userData.nama || 'Ketua PAC')}</button>
      <ul class="dropdown-menu dropdown-menu-end"><li><a class="dropdown-item" href="${BASE_PATH}ketua_pac.html"><i class="bi bi-gear-wide me-2"></i>Dashboard</a></li><li><hr class="dropdown-divider"></li><li><button class="dropdown-item" id="apiLogoutBtn" type="button"><i class="bi bi-box-arrow-right me-2"></i>Logout</button></li></ul></div>`;
  } else if (userRole === 'member') {
    html = `<span class="badge bg-light text-dark px-3 py-2 rounded-pill me-2"><i class="bi bi-person-circle me-1"></i>Member</span>
      <div class="dropdown"><button class="btn btn-outline-primary rounded-pill px-4 dropdown-toggle" type="button" data-bs-toggle="dropdown"><i class="bi bi-person-circle me-1"></i> ${escapeHtml(userData.nama || 'Member')}</button>
      <ul class="dropdown-menu dropdown-menu-end"><li><a class="dropdown-item" href="${BASE_PATH}member.html"><i class="bi bi-speedometer2 me-2"></i>Dashboard</a></li><li><hr class="dropdown-divider"></li><li><button class="dropdown-item" id="apiLogoutBtn" type="button"><i class="bi bi-box-arrow-right me-2"></i>Logout</button></li></ul></div>`;
  } else {
    html = `<span class="badge bg-light text-dark px-3 py-2 rounded-pill me-2"><i class="bi bi-person-circle me-1"></i>Guest</span>
      <button class="btn btn-outline-primary rounded-pill px-4" id="apiLoginBtn" type="button">Login</button>`;
  }

  menu.innerHTML = html;
  document.getElementById('apiLogoutBtn')?.addEventListener('click', function (e) { e.preventDefault(); logout(); });
  document.getElementById('apiLoginBtn')?.addEventListener('click', function () { window.location.href = BASE_PATH + 'login.html'; });
}

// ============================================================
// CORE: CALL API (GAS)
// ============================================================
export function callApi(action, params = {}, method = 'GET', timeout = DEFAULT_TIMEOUT_MS) {
  method = String(method || 'GET').toUpperCase();
  if (!isOnline()) return Promise.resolve({ success: false, error: 'Browser sedang offline.', _offline: true });
  if (!isScriptUrlValid()) return Promise.resolve({ success: false, error: 'Konfigurasi server tidak valid.', _configError: true });
  if (_isCircuitOpen()) {
    const remaining = Math.max(0, _circuit.COOLDOWN_MS - (Date.now() - _circuit.openedAt));
    return Promise.resolve({
      success: false,
      error: `Server sibuk — coba lagi dalam ${Math.ceil(remaining / 1000)}s`,
      _circuitOpen: true, _retryAfterMs: remaining,
    });
  }

  const dedupParams = { ...params };
  delete dedupParams._t;
  delete dedupParams._nocache;
  const useDedup = (method === 'GET');
  const dedupeKey = useDedup ? `${method}:${action}:${JSON.stringify(dedupParams)}` : null;
  if (useDedup && pendingRequests.has(dedupeKey)) return pendingRequests.get(dedupeKey);

  const promise = new Promise((resolve) => {
    try {
      const cleanParams = {};
      Object.keys(params || {}).forEach(key => {
        const val = params[key];
        if (val === undefined || val === null) return;
        if (val instanceof Date) cleanParams[key] = val.toISOString();
        else if (shouldJsonSerialize(val)) cleanParams[key] = JSON.stringify(val);
        else cleanParams[key] = val;
      });

      const activeUrl = getActiveScriptUrl();
      let url = activeUrl;
      let fetchOptions;

      if (method === 'GET') {
        const qs = new URLSearchParams({ action, ...cleanParams }).toString();
        url += (url.includes('?') ? '&' : '?') + qs;
        fetchOptions = {
          method: 'GET', mode: 'cors', redirect: 'follow', credentials: 'omit',
          cache: 'no-store', headers: { 'Accept': 'application/json' },
        };
      } else {
        const body = new URLSearchParams({ action, ...cleanParams }).toString();
        fetchOptions = {
          method: 'POST', mode: 'cors', redirect: 'follow', credentials: 'omit',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body,
        };
      }

      const retries = (method === 'GET') ? MAX_RETRY : 0;
      _fetchWithRetry(url, fetchOptions, timeout, retries)
        .then(response => {
          if (response && response.success) _recordSuccess();
          else if (response && response.error) _recordFailure(_classifyError(response.error));
          resolve(response);
        })
        .catch(err => {
          const errorType = _classifyError(err.message);
          _recordFailure(errorType);
          resolve({ success: false, error: err.message || 'Unknown error', _errorType: errorType });
        });
    } catch (e) { resolve({ success: false, error: e.message }); }
  });

  if (useDedup) {
    pendingRequests.set(dedupeKey, promise);
    promise.finally(() => { setTimeout(() => pendingRequests.delete(dedupeKey), DEDUP_WINDOW_MS); });
  }
  return promise;
}

async function _fetchWithRetry(url, options, timeout, maxRetry) {
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetry; attempt++) {
    try {
      const result = await _fetchOnce(url, options, timeout);
      if (!result._httpError || !result._retryable) return result;
      lastError = new Error(result.error);
      if (attempt < maxRetry) {
        const delay = 500 * Math.pow(2, attempt);
        await _sleep(delay);
        continue;
      }
    } catch (e) {
      lastError = e;
      if (attempt < maxRetry) {
        const delay = 500 * Math.pow(2, attempt);
        await _sleep(delay);
        continue;
      }
    }
  }
  throw lastError || new Error('Request failed after retries');
}

function _fetchOnce(url, options, timeout) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);
    const startTime = Date.now();
    fetch(url, { ...options, signal: controller.signal })
      .then(response => {
        clearTimeout(timeoutId);
        if (!response.ok) {
          const retryable = response.status >= 500 && response.status < 600;
          return response.text().then(() => {
            resolve({
              success: false,
              error: `Server Error (${response.status}). Coba lagi dalam beberapa saat.`,
              _httpError: true, _retryable: retryable,
            });
          });
        }
        return response.text().then(text => {
          // 🔥 FIX v30.1.4: body kosong jangan disamarkan sebagai sukses array kosong
          if (!text || text.trim() === '') {
            return resolve({
              success: false,
              error: 'Respons server kosong.',
              _emptyResponse: true,
            });
          }
          const trimmed = text.trim();
          if (trimmed.startsWith('<') || trimmed.toLowerCase().includes('<html')) {
            if (text.includes('accounts.google.com') || text.includes('Sign in')) {
              return resolve({
                success: false,
                error: 'Deployment GAS belum di-set "Anyone". Buka GAS → Deploy → Manage Deployments → Who has access → "Anyone".',
                _configError: true,
              });
            }
            return resolve({
              success: false,
              error: 'Server mengembalikan HTML, bukan JSON. Cek deployment GAS.',
              _configError: true,
            });
          }
          try {
            const data = JSON.parse(text);
            if (data && typeof data === 'object' && !Array.isArray(data)) {
              if (data.success === undefined) resolve({ success: true, data });
              else resolve(data);
            } else resolve({ success: true, data });
          } catch (parseErr) {
            resolve({ success: false, error: `JSON parse error: ${parseErr.message}`, _parseError: true });
          }
        });
      })
      .catch(err => {
        clearTimeout(timeoutId);
        if (err.name === 'AbortError') {
          reject(new Error(`Request timeout (${Date.now() - startTime}ms). Server tidak merespons.`));
        } else if (err.name === 'TypeError' && err.message && err.message.includes('Failed to fetch')) {
          reject(new Error('CORS_ERROR: Gagal terhubung ke server. Kemungkinan: (1) Deployment GAS belum "Anyone", (2) Koneksi internet bermasalah.'));
        } else {
          reject(new Error(err.message || 'Network error'));
        }
      });
  });
}

function _sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// ============================================================
// CACHE
// ============================================================
export async function fetchWithCache(action, params = {}, cacheKey, cacheAgeMinutes = 30, forceRefresh = false) {
  if (!cacheKey) return await callApi(action, params, 'GET');
  const fullKey = CACHE_PREFIX + cacheKey;
  const now = Date.now();
  let cached = null;
  try {
    const item = safeLocalGet(fullKey);
    if (item) {
      const parsed = JSON.parse(item);
      if (parsed && (now - parsed.timestamp) < cacheAgeMinutes * 60 * 1000) cached = parsed.data;
      else safeLocalRemove(fullKey);
    }
  } catch (e) {}
  if (!forceRefresh && cached !== null) return cached;
  try {
    const res = await callApi(action, params, 'GET');
    // 🔥 FIX v30.1.4: jangan simpan objek error ke cache
    if (res && res.success === false) {
      if (cached !== null) return cached;
      throw new Error(res.error || 'Gagal memuat data');
    }
    let data = (res && res.data !== undefined) ? res.data : res;
    if (data === undefined || data === null) data = [];
    safeLocalSet(fullKey, JSON.stringify({ data, timestamp: now }));
    return data;
  } catch (e) {
    if (cached !== null) return cached;
    throw e;
  }
}

// ============================================================
// PUBLIC ACCESS GUARD
// ============================================================
let _loginModeCache = { value: null, timestamp: 0 };
const LOGIN_MODE_CACHE_MS = 30000;

export async function guardPublicAccess() {
  if (userRole) return true;
  try {
    let enabled = false;
    const now = Date.now();
    if (_loginModeCache.value !== null && (now - _loginModeCache.timestamp) < LOGIN_MODE_CACHE_MS) {
      enabled = _loginModeCache.value;
    } else {
      const modeRes = await getLoginMode();
      // 🔥 FIX v30.1.4: dukung baik res.enabled maupun res.data.enabled
      enabled = !!(
        modeRes &&
        modeRes.success &&
        (modeRes.enabled !== undefined ? modeRes.enabled : modeRes.data?.enabled)
      );
      _loginModeCache = { value: enabled, timestamp: now };
    }
    if (enabled) {
      const redirect = window.location.pathname + window.location.search;
      window.location.href = BASE_PATH + 'login.html?redirect=' + encodeURIComponent(redirect);
      return false;
    }
    return true;
  } catch (e) { return true; }
}

// ============================================================
// FORM FIELDS DEFAULT
// ============================================================
export function getDefaultFormFields() {
  return [
    { id: 'nama_lengkap', label: 'Nama Lengkap', type: 'text', options: '', required: true, isCore: true },
    { id: 'tempat_tgl_lahir', label: 'Tempat & Tanggal Lahir', type: 'text', options: '', required: true, isCore: true },
    { id: 'pekerjaan', label: 'Pekerjaan', type: 'text', options: '', required: true, isCore: true },
    { id: 'pendidikan_terakhir', label: 'Pendidikan Terakhir', type: 'text', options: '', required: true, isCore: true },
    { id: 'alamat', label: 'Alamat', type: 'textarea', options: '', required: true, isCore: true },
    { id: 'no_hp', label: 'No HP', type: 'text', options: '', required: true, isCore: true },
    { id: 'email', label: 'Email', type: 'text', options: '', required: true, isCore: true },
    { id: 'utusan', label: 'Utusan (PAC)', type: 'select', options: 'PAC Bantul,PAC Banguntapan,PAC Sewon,PAC Kasihan,PAC Pajangan,PAC Sedayu,PAC Pandak,PAC Piyungan,PAC Pleret,PAC Jetis,PAC Imogiri,PAC Dlingo,PAC Bambanglipuro,PAC Sanden,PAC Kretek,PAC Pundong,PAC Srandakan,Lainnya', required: true, isCore: true },
    { id: 'pengalaman_organisasi', label: 'Pengalaman Organisasi', type: 'textarea', options: '', required: true, isCore: true },
    { id: 'foto', label: 'Foto', type: 'file', options: '', required: true, isCore: true },
    { id: 'surat_rekomendasi', label: 'Surat Rekomendasi', type: 'file', options: '', required: false, isCore: true },
  ];
}

// ============================================================
// DATE UTILS
// ============================================================
export function formatDateID(dateInput, opts) {
  if (!dateInput) return '-';
  try {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleDateString('id-ID', opts || { day: '2-digit', month: 'short', year: 'numeric' });
  } catch (e) { return '-'; }
}

export function formatDateTimeID(dateInput) {
  if (!dateInput) return '-';
  try {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleString('id-ID', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch (e) { return '-'; }
}

export function getLocalDateOnly(dateInput) {
  if (dateInput === null || dateInput === undefined) return '';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function timeSinceID(dateInput) {
  if (!dateInput) return '';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  const secs = Math.floor((Date.now() - d.getTime()) / 1000);
  if (secs < 60) return secs + ' dtk lalu';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return mins + ' mnt lalu';
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + ' jam lalu';
  const days = Math.floor(hrs / 24);
  if (days < 30) return days + ' hr lalu';
  const months = Math.floor(days / 30);
  if (months < 12) return months + ' bln lalu';
  return Math.floor(months / 12) + ' thn lalu';
}

// ============================================================
// FILE UTILS
// ============================================================
export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('File kosong'));
    if (file.size === 0) return reject(new Error('File kosong (0 byte)'));
    const reader = new FileReader();
    reader.onload = () => {
      const r = reader.result;
      if (!r || typeof r !== 'string') return reject(new Error('Hasil baca file tidak valid'));
      resolve(r);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file'));
    reader.readAsDataURL(file);
  });
}

export function uploadToDrive(token, file, fileNameOverride) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('File kosong'));
    if (!token) return reject(new Error('Token tidak tersedia'));
    const formData = new FormData();
    formData.append('metadata', new Blob([JSON.stringify({ name: fileNameOverride || file.name })], { type: 'application/json' }));
    formData.append('file', file);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart');
    xhr.setRequestHeader('Authorization', 'Bearer ' + token);
    xhr.timeout = 120000;
    xhr.onload = () => {
      if (xhr.status === 200 || xhr.status === 201) {
        try { resolve(JSON.parse(xhr.responseText)); }
        catch (e) { reject(new Error('Respons Drive tidak valid')); }
      } else reject(new Error(`Upload Drive gagal (HTTP ${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Network error saat upload ke Drive'));
    xhr.ontimeout = () => reject(new Error('Upload Drive timeout'));
    xhr.send(formData);
  });
}

export function downloadJSON(data, filename) {
  try {
    const json = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename || `export_${getLocalDateOnly(new Date())}.json`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch (e) { return false; }
}

export function downloadCSV(rows, headers, filename) {
  try {
    const headerLine = headers.map(h => `"${String(h).replace(/"/g, '""')}"`).join(',');
    const dataLines = rows.map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','));
    const csv = '\uFEFF' + [headerLine, ...dataLines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename || `export_${getLocalDateOnly(new Date())}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch (e) { return false; }
}

// ============================================================
// HEALTH CHECK & BOOTSTRAP
// ============================================================
export function getAppVersion() { return APP_VERSION; }
export async function healthCheck() { return await callApi('health', {}, 'GET', HEALTH_TIMEOUT_MS); }
export async function ping() { return await callApi('ping', {}, 'GET', HEALTH_TIMEOUT_MS); }
export async function testConnection() {
  try {
    const res = await callApi('ping', {}, 'GET', HEALTH_TIMEOUT_MS);
    return res && res.success === true;
  } catch (e) { return false; }
}
// 🔥 FIX v30.1.4: terima timeoutMs agar selaras dengan BATCH_TIMEOUT_MS di admin.js
export function getBootstrapData(timeoutMs = DEFAULT_TIMEOUT_MS) {
  return callApi('getBootstrapData', {}, 'GET', timeoutMs);
}
export function getPublicBootstrap(timeoutMs = DEFAULT_TIMEOUT_MS) {
  return callApi('getPublicBootstrap', {}, 'GET', timeoutMs);
}

// ============================================================
// AUTH (ADMIN/KETUA PAC/MEMBER) & REMOTE AUTH
// ============================================================
// Catatan: metode GET dipertahankan sementara sampai 01_Core_Router.gs dikonfirmasi.
export function verifyAdmin(username, password) { return callApi('verifyAdmin', { username, password }, 'GET'); }
export function verifyKetuaPAC(username, password) { return callApi('verifyKetuaPAC', { username, password }, 'GET'); }
export function verifyMember(username, password) { return callApi('verifyMember', { username, password }, 'GET'); }
export function updateAdminPassword(username, newPassword) { return callApi('updateAdminPassword', { username, newPassword }, 'POST'); }
export function issueRemoteToken(params) { return callApi('issueRemoteToken', params, 'POST'); }
export function validateRemoteToken(authToken) { return callApi('validateRemoteToken', { authToken }, 'GET'); }
export function repairAuthSecret(params) { return callApi('repairAuthSecret', params, 'POST'); }
export function getKetuaPACScopeInfo(params) { return callApi('getKetuaPACScopeInfo', params || {}, 'GET'); }
export function updateKetuaPACScope(params) { return callApi('updateKetuaPACScope', params || {}, 'POST'); }

// ============================================================
// PESERTA
// ============================================================
export function getPesertaList(statusOrParams) {
  return callApi('getPesertaList', toParams(statusOrParams, 'status'), 'GET');
}
export function submitPeserta(data) { return callApi('submitPeserta', data, 'POST'); }
export function updatePeserta(data) { return callApi('updatePeserta', data, 'POST'); }
export function deletePeserta(id) { return callApi('deletePeserta', { id }, 'POST'); }
export function approvePeserta(id) { return callApi('approvePeserta', { id }, 'POST'); }
export function rejectPeserta(id) { return callApi('rejectPeserta', { id }, 'POST'); }
export function getPesertaById(id) { return callApi('getPesertaById', { id }, 'GET'); }
export function getPesertaCredentials(id) { return callApi('getPesertaCredentials', { id }, 'GET'); }
export function resetPesertaPassword(id, newPassword) { return callApi('resetPesertaPassword', { id, newPassword }, 'POST'); }
export function getTotalPeserta() { return callApi('getTotalPeserta', {}, 'GET'); }
export function getAlumniList() { return callApi('getAlumniList', {}, 'GET'); }
export function moveToAlumni(id) { return callApi('moveToAlumni', { id }, 'POST'); }
export function moveMultipleToAlumni(ids) { return callApi('moveMultipleToAlumni', { ids }, 'POST'); }
export function moveBackToActive(id) { return callApi('moveBackToActive', { id }, 'POST'); }

// ============================================================
// ABSENSI
// ============================================================
export function getSesiAbsen() { return callApi('getSesiAbsen', {}, 'GET'); }
export function addSesiAbsen(nama, waktuMulai, waktuSelesai, aktif, password) {
  return callApi('addSesiAbsen', { nama, waktu_mulai: waktuMulai, waktu_selesai: waktuSelesai, aktif, password }, 'POST');
}
export function updateSesiAbsen(id, nama, waktuMulai, waktuSelesai, aktif, password) {
  return callApi('updateSesiAbsen', { id, nama, waktu_mulai: waktuMulai, waktu_selesai: waktuSelesai, aktif, password }, 'POST');
}
export function deleteSesiAbsen(id) { return callApi('deleteSesiAbsen', { id }, 'POST'); }
export function regenerateQRSesi(id) { return callApi('regenerateQRSesi', { id }, 'POST'); }
export function toggleAttendanceSession(id, open) { return callApi('toggleAttendanceSession', { id, open }, 'POST'); }
export function getAttendanceSessionStatus(id) { return callApi('getAttendanceSessionStatus', { id }, 'GET'); }
export function submitAbsen(nama, sesiId, tandaTangan, password, qrToken, pesertaId) {
  return callApi('submitAbsen', { nama, sesiId, tandaTangan, password, qrToken, pesertaId }, 'POST');
}
export function getAbsensiResponses() { return callApi('getAbsensiResponses', {}, 'GET'); }
export function getAttendanceBySesi(sesiId) { return callApi('getAttendanceBySesi', { sesiId }, 'GET'); }
export function deleteAbsensi(params) { return callApi('deleteAbsensi', params, 'POST'); }
export function getAttendanceMatrix() { return callApi('getAttendanceMatrix', {}, 'GET'); }
export function exportAttendanceMatrixCSV() { return callApi('exportAttendanceMatrixCSV', {}, 'GET'); }

// ============================================================
// MATERI
// ============================================================
export function getMateriList() { return callApi('getMateriList', {}, 'GET'); }
export function addMateri(judul, deskripsi, file, fileName, uploadBy) {
  return callApi('addMateri', { judul, deskripsi, file, fileName, uploadBy }, 'POST');
}
export function updateMateri(params) { return callApi('updateMateri', params, 'POST'); }
export function deleteMateri(id, fileId) { return callApi('deleteMateri', { id, fileId }, 'POST'); }
export function proxyMateriFile(fileId) { return callApi('proxyMateriFile', { fileId }, 'GET', DEFAULT_TIMEOUT_MS); }
export function convertMateriToPdf(fileId) { return callApi('convertMateriToPdf', { fileId }, 'POST', BULK_TIMEOUT_MS); }

// ============================================================
// SKRINING
// ============================================================
export function getSkriningQuestions() { return callApi('getSkriningQuestions', {}, 'GET'); }
export function addSkriningQuestion(params) { return callApi('addSkriningQuestion', params, 'POST'); }
export function updateSkriningQuestion(params) { return callApi('updateSkriningQuestion', params, 'POST'); }
export function deleteSkriningQuestion(id) { return callApi('deleteSkriningQuestion', { id }, 'POST'); }
export function submitSkrining(params) { return callApi('submitSkrining', params, 'POST'); }
export function getSkriningResponses() { return callApi('getSkriningResponses', {}, 'GET'); }
export function updateSkriningResponse(params) { return callApi('updateSkriningResponse', params, 'POST'); }
// 🔥 FIX v30.1.4: terima scalar id ATAU object { id, _rowIndex } (hindari off-by-one)
export function deleteSkriningResponse(idOrPayload) {
  return callApi('deleteSkriningResponse', toParams(idOrPayload, 'id'), 'POST');
}

// ============================================================
// PRETEST & POSTTEST
// ============================================================
export function getPretestQuestions() { return callApi('getPretestQuestions', {}, 'GET'); }
export function addPretestQuestion(params) { return callApi('addPretestQuestion', params, 'POST'); }
export function updatePretestQuestion(params) { return callApi('updatePretestQuestion', params, 'POST'); }
export function deletePretestQuestion(id) { return callApi('deletePretestQuestion', { id }, 'POST'); }
export function submitPretest(nama, nohp, alamat, answers, score) {
  return callApi('submitPretest', { nama, nohp, alamat, answers, score }, 'POST');
}
export function getPretestResponses() { return callApi('getPretestResponses', {}, 'GET'); }

export function getPosttestQuestions() { return callApi('getPosttestQuestions', {}, 'GET'); }
export function addPosttestQuestion(params) { return callApi('addPosttestQuestion', params, 'POST'); }
export function updatePosttestQuestion(params) { return callApi('updatePosttestQuestion', params, 'POST'); }
export function deletePosttestQuestion(id) { return callApi('deletePosttestQuestion', { id }, 'POST'); }
export function submitPosttest(nama, nohp, alamat, answers, score) {
  return callApi('submitPosttest', { nama, nohp, alamat, answers, score }, 'POST');
}
export function getPosttestResponses() { return callApi('getPosttestResponses', {}, 'GET'); }

// ============================================================
// KADER
// ============================================================
export function getKaderList() { return callApi('getKaderList', {}, 'GET'); }
export function addKader(params) { return callApi('addKader', params, 'POST'); }
export function updateKader(params) { return callApi('updateKader', params, 'POST'); }
export function deleteKader(id) { return callApi('deleteKader', { id }, 'POST'); }

// ============================================================
// INFO & USULAN
// ============================================================
export function getInfoList() { return callApi('getInfoList', {}, 'GET'); }
export function addInfo(params) { return callApi('addInfo', params, 'POST'); }
export function updateInfo(params) { return callApi('updateInfo', params, 'POST'); }
export function deleteInfo(id) { return callApi('deleteInfo', { id }, 'POST'); }
export function toggleInfoStatus(id) { return callApi('toggleInfoStatus', { id }, 'POST'); }
export function getUsulanList() { return callApi('getUsulanList', {}, 'GET'); }
export function submitUsulan(params) { return callApi('submitUsulan', params, 'POST'); }
export function updateUsulanStatus(id, status) { return callApi('updateUsulanStatus', { id, status }, 'POST'); }

// ============================================================
// ASSETS
// ============================================================
export function getAssetList() { return callApi('getAssetList', {}, 'GET'); }
export function addAsset(params) { return callApi('addAsset', params, 'POST'); }
export function updateAsset(params) { return callApi('updateAsset', params, 'POST'); }
export function deleteAsset(id) { return callApi('deleteAsset', { id }, 'POST'); }
export function getFolders(params) { return callApi('getFolders', params || {}, 'GET'); }
export function addFolder(nama, parentId) { return callApi('addFolder', { nama, parentId }, 'POST'); }
export function deleteFolder(id) { return callApi('deleteFolder', { id }, 'POST'); }
export function toggleFolderPublic(params) { return callApi('toggleFolderPublic', params, 'POST'); }
export function toggleFolderHideFromGallery(params) { return callApi('toggleFolderHideFromGallery', params, 'POST'); }
export function setFolderPassword(params) { return callApi('setFolderPassword', params, 'POST'); }
export function clearFolderPassword(params) { return callApi('clearFolderPassword', params, 'POST'); }
export function verifyFolderPassword(params) { return callApi('verifyFolderPassword', params, 'GET'); }
export function getAssetPublicConfig() { return callApi('getAssetPublicConfig', {}, 'GET'); }
export function verifyAssetPublicPassword(params) { return callApi('verifyAssetPublicPassword', params, 'GET'); }
export function setAssetPublicPassword(params) { return callApi('setAssetPublicPassword', params, 'POST'); }
export function publishAllAssetsToPublic() { return callApi('publishAllAssetsToPublic', {}, 'POST'); }

// ============================================================
// DRIVE
// ============================================================
export function getDriveToken() { return callApi('getDriveToken', {}, 'GET'); }

// ============================================================
// CERTIFICATES
// ============================================================
export function getUploadedCertificates() { return callApi('getUploadedCertificates', {}, 'GET'); }
export function getCertificateTemplates() { return callApi('getCertificateTemplates', {}, 'GET'); }
export function addCertificateTemplateManual(params) { return callApi('addCertificateTemplateManual', params, 'POST'); }
export function updateCertificateTemplate(params) { return callApi('updateCertificateTemplate', params, 'POST'); }
export function deleteCertificateTemplate(id) { return callApi('deleteCertificateTemplate', { id }, 'POST'); }
export function generateCertificateForParticipant(templateId, pesertaId) {
  return callApi('generateCertificateForParticipant', { templateId, pesertaId }, 'POST');
}
export function generateCertificates(params) { return callApi('generateCertificates', params, 'POST'); }
export function uploadManualCertificate(params) { return callApi('uploadManualCertificate', params, 'POST'); }
export function deleteCertificate(id) { return callApi('deleteCertificate', { id }, 'POST'); }
export function getCertPresets() { return callApi('getCertPresets', {}, 'GET'); }
export function addCertPreset(params) { return callApi('addCertPreset', params, 'POST'); }
export function updateCertPreset(params) { return callApi('updateCertPreset', params, 'POST'); }
export function deleteCertPreset(id) { return callApi('deleteCertPreset', { id }, 'POST'); }
export function listCertificateLayouts() { return callApi('listCertificateLayouts', {}, 'GET'); }
export function saveCertificateLayout(nama, data_json, id) {
  return callApi('saveCertificateLayout', { nama, data_json, id }, 'POST');
}
export function getCertificateLayout(identifier) {
  const p = (typeof identifier === 'object') ? identifier : { nama: identifier };
  return callApi('getCertificateLayout', p, 'GET');
}
export function verifyCertificate(nomor) { return callApi('verifyCertificate', { nomor }, 'GET'); }
export function getNextCertificateNumber() { return callApi('getNextCertificateNumber', {}, 'GET'); }

// ============================================================
// ⭐ DIGITAL SIGNATURE — v30.1.4 ROBUST
// ============================================================
export function getAllDigitalApprovals() {
  return callApi('getAllDigitalApprovals', {}, 'GET', TTD_TIMEOUT_MS);
}

export function bulkGenerateTTD(params) {
  return callApi('bulkGenerateTTD', params || {}, 'POST', BULK_TIMEOUT_MS);
}

export function submitDigitalSignature(
  role, nama, signature, password, peserta_nama, kegunaan, peserta_id
) {
  return callApi('submitDigitalSignature', {
    role,
    nama,
    signature,
    password,
    peserta_nama: peserta_nama || '',
    peserta_id: peserta_id || '',
    kegunaan: kegunaan || 'Untuk verifikasi sertifikat PKD',
  }, 'POST', TTD_TIMEOUT_MS);
}

export function getDigitalApproval(role) {
  return callApi('getDigitalApproval', { role }, 'GET', TTD_TIMEOUT_MS);
}

export function deleteDigitalApprovalByPeserta(peserta_nama) {
  return callApi('deleteDigitalApprovalByPeserta', { peserta_nama }, 'POST', TTD_TIMEOUT_MS);
}

export function getSignPasswords() {
  return callApi('getSignPasswords', {}, 'GET', TTD_TIMEOUT_MS);
}

export function updateSignPassword(role, newPassword) {
  return callApi('updateSignPassword', { role, newPassword }, 'POST', TTD_TIMEOUT_MS);
}

export async function verifySignPassword(role, password) {
  if (!role || !ALLOWED_SIGN_ROLES.includes(role)) {
    return { success: false, valid: false, error: 'Role tidak valid' };
  }
  if (!password) {
    return { success: false, valid: false, error: 'Password wajib diisi' };
  }

  const res = await callApi('verifySignPassword', { role, password }, 'POST', TTD_TIMEOUT_MS);

  if (res && res.valid === true) return { success: true, valid: true };
  if (res && res.valid === false) return { success: false, valid: false, error: res.error || 'Password salah' };
  if (res && typeof res.success === 'boolean') {
    return { ...res, valid: res.success };
  }
  if (res && res.data && typeof res.data === 'object') {
    if (res.data.valid === true) return { success: true, valid: true };
    if (res.data.valid === false) return { success: false, valid: false, error: res.data.error || 'Password salah' };
  }
  return { success: false, valid: false, error: (res && res.error) || 'Gagal verifikasi password' };
}

export function bulkSignForRole(
  role, nama, signature, password, filterPac, kegunaan, pesertaNames, pesertaIds
) {
  if (!role || !ALLOWED_SIGN_ROLES.includes(role)) {
    return Promise.resolve({ success: false, error: 'Role tidak valid' });
  }
  if (!nama) {
    return Promise.resolve({ success: false, error: 'Nama penanda tangan wajib diisi' });
  }
  if (!signature || String(signature).indexOf('data:image/') !== 0) {
    return Promise.resolve({ success: false, error: 'Data tanda tangan tidak valid' });
  }
  if (!password) {
    return Promise.resolve({ success: false, error: 'Password wajib diisi' });
  }

  const hasFilter = Boolean(filterPac);
  const hasNames = Array.isArray(pesertaNames) && pesertaNames.length > 0;
  const hasIds = Array.isArray(pesertaIds) && pesertaIds.length > 0;

  if (!hasFilter && !hasNames && !hasIds) {
    return Promise.resolve({
      success: false,
      error: 'Target peserta kosong. Sertakan filter lokasi atau daftar peserta.',
    });
  }

  const params = {
    role, nama, signature, password,
    filterPac: filterPac || '',
    kegunaan: kegunaan || 'Untuk verifikasi sertifikat PKD',
  };

  if (hasNames) params.peserta_names = JSON.stringify(pesertaNames);
  if (hasIds) params.peserta_ids = JSON.stringify(pesertaIds.map(String));

  return callApi('bulkSignForRole', params, 'POST', BULK_TIMEOUT_MS);
}

export async function getSignatureOrderStatus() {
  const res = await callApi('getSignatureOrderStatus', {}, 'GET', TTD_TIMEOUT_MS);

  // 🔥 FIX v30.1.4: teruskan error server alih-alih mengembalikan success: true
  if (!res) {
    return { success: false, data: {}, error: 'Respons status TTD kosong' };
  }
  if (res.success === false) {
    return { success: false, data: {}, error: res.error || 'Gagal memuat status TTD', _errorType: res._errorType };
  }

  let rawData = {};
  if (res.success && res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
    rawData = res.data;
  } else if (typeof res === 'object' && !Array.isArray(res) && !('success' in res)) {
    rawData = res;
  } else if (Array.isArray(res.data)) {
    const map = {};
    res.data.forEach(row => {
      if (row && row.peserta_nama) {
        map[row.peserta_nama] = {
          ketua_pc: Boolean(row.ketua_pc),
          sekretaris: Boolean(row.sekretaris),
          instruktur: Boolean(row.instruktur),
        };
      }
    });
    return { success: true, data: map };
  }

  return { success: true, data: rawData };
}

export async function getSignatureFullByPeserta(pesertaNamaOrParams) {
  const params = (typeof pesertaNamaOrParams === 'object')
    ? (pesertaNamaOrParams || {})
    : { peserta_nama: pesertaNamaOrParams || '' };
  try {
    const res = await callApi('getSignatureFullByPeserta', params, 'GET', TTD_TIMEOUT_MS);
    // 🔥 FIX v30.1.4: teruskan error server
    if (!res) {
      return { success: false, data: [], error: 'Respons TTD peserta kosong' };
    }
    if (res.success === false) {
      return { success: false, data: [], error: res.error || 'Gagal memuat TTD peserta', _errorType: res._errorType };
    }

    let list = [];
    if (res.success && Array.isArray(res.data)) list = res.data;
    else if (Array.isArray(res)) list = res;
    else if (res.data && Array.isArray(res.data.data)) list = res.data.data;
    return { success: true, data: list };
  } catch (e) {
    return { success: false, data: [], error: e.message || 'Timeout API TTD' };
  }
}

// ============================================================
// ⭐ SIGNATURE QUEUE — v30.1.4 (FORM-URLENCODED + BATCH 10)
// ============================================================

export async function getSignatureQueue() {
  try {
    const res = await callApi('getSignatureQueue', {}, 'GET', QUEUE_TIMEOUT_MS);

    let list = [];
    if (Array.isArray(res)) list = res;
    else if (res && Array.isArray(res.data)) list = res.data;
    else if (res && res.data && Array.isArray(res.data.data)) list = res.data.data;
    else if (res && res.data && typeof res.data === 'object') {
      list = Object.keys(res.data).map(k => res.data[k]);
    }

    const normalized = list.map(item => ({
      peserta_nama: String(item.peserta_nama || item.nama || item.nama_peserta || '').trim(),
      peserta_id:   String(item.peserta_id   || item.id   || ''),
      selected_by:  String(item.selected_by  || 'ketua_pc'),
      selected_at:  String(item.selected_at  || ''),
      notes:        String(item.notes        || ''),
    }));

    const cleaned = normalized.filter(x => x.peserta_nama);

    if (res && res.success === false) {
      return {
        success: false,
        data: cleaned,
        error: res.error || 'Gagal ambil antrean',
        _errorType: res._errorType,
      };
    }

    console.log(`[Queue] loaded ${cleaned.length} peserta:`, cleaned.map(x => x.peserta_nama));
    return { success: true, data: cleaned };
  } catch (e) {
    console.error('[Queue] error:', e);
    return { success: false, data: [], error: e.message || 'Timeout API Antrean' };
  }
}

export function addToSignatureQueue(pesertaNama, pesertaId, selectedBy, notes) {
  return callApi('addToSignatureQueue', {
    peserta_nama: pesertaNama,
    peserta_id: pesertaId || '',
    selected_by: selectedBy || 'ketua_pc',
    notes: notes || '',
  }, 'POST', QUEUE_TIMEOUT_MS);
}

export async function addBulkToSignatureQueue(items, selectedBy, onProgress) {
  const clean = s => String(s || '')
    .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const normalized = (Array.isArray(items) ? items : []).map(it => {
    const nama = clean(it.peserta_nama || it.nama_lengkap || it.nama || it.nama_peserta);
    const id = String(it.peserta_id || it.id || '').trim();
    return {
      peserta_nama: nama,
      nama_lengkap: nama,
      nama,
      peserta_id:   id,
      id,
      selected_by:  String(it.selected_by || selectedBy || 'admin'),
      notes:        String(it.notes || ''),
    };
  }).filter(x => x.peserta_nama);

  if (normalized.length === 0) {
    return { success: false, error: 'Tidak ada peserta dipilih' };
  }

  const BATCH_SIZE = 10;
  const BATCH_TIMEOUT_MS = 20000;
  const TOTAL_BUDGET_MS  = 180000;
  const BATCH_DELAY_MS   = 150;

  const totalBatches = Math.ceil(normalized.length / BATCH_SIZE);
  const startTime = Date.now();

  const allResults = {
    added: 0, skipped: 0, total_items: normalized.length,
    skipped_names: [], notFound: [], errors: [], batches: totalBatches,
    batches_done: 0, aborted: false,
  };

  console.log(`[Queue] addBulk: ${normalized.length} items → ${totalBatches} batch (batch_size=${BATCH_SIZE})`);

  for (let i = 0; i < normalized.length; i += BATCH_SIZE) {
    if (Date.now() - startTime > TOTAL_BUDGET_MS) {
      allResults.aborted = true;
      allResults.errors.push(`Budget waktu habis setelah ${allResults.added} peserta`);
      console.warn('[Queue] TOTAL BUDGET EXCEEDED — abort');
      break;
    }

    const batch = normalized.slice(i, i + BATCH_SIZE);
    const batchNum = Math.floor(i / BATCH_SIZE) + 1;

    if (typeof onProgress === 'function') {
      try {
        onProgress({ batchNum, totalBatches, done: i, total: normalized.length });
      } catch (e) { /* silent */ }
    }

    console.log(`[Queue] Batch ${batchNum}/${totalBatches}: ${batch.length} items`);

    try {
      const payload = {
        items: JSON.stringify(batch),
        selected_by: selectedBy || 'admin',
      };
      let res = await callApi('queueAddDirect', payload, 'POST', BATCH_TIMEOUT_MS);
      if (res && res.success === false && /tidak dikenal/i.test(String(res.error || ''))) {
        console.warn('[Queue] queueAddDirect belum ada di backend → fallback addBulkToSignatureQueue');
        res = await callApi('addBulkToSignatureQueue', payload, 'POST', BATCH_TIMEOUT_MS);
      }

      console.log(`[Queue] Batch ${batchNum} response:`, JSON.stringify(res).substring(0, 300));

      if (res && res.success) {
        const data = res.data || {};
        allResults.added += Number(data.added || 0);
        allResults.skipped += Number(data.skipped || 0);
        if (Array.isArray(data.skipped_names)) allResults.skipped_names.push(...data.skipped_names);
        const nf = data.notFound || data.not_found;
        if (Array.isArray(nf)) allResults.notFound.push(...nf.map(String));
        allResults.batches_done = batchNum;
        console.log(`[Queue] Batch ${batchNum} ✅ added: ${data.added}, skipped: ${data.skipped}, notFound: ${Array.isArray(nf) ? nf.length : 0}`);
      } else {
        allResults.errors.push(res?.error || `Batch ${batchNum} failed`);
        console.error(`[Queue] Batch ${batchNum} error:`, res?.error);
      }
    } catch (e) {
      allResults.errors.push(`Batch ${batchNum}: ${e.message}`);
      console.error(`[Queue] Batch ${batchNum} exception:`, e);
    }

    if (i + BATCH_SIZE < normalized.length) {
      await new Promise(r => setTimeout(r, BATCH_DELAY_MS));
    }
  }

  if (typeof onProgress === 'function') {
    try {
      onProgress({
        batchNum: allResults.batches_done, totalBatches,
        done: normalized.length, total: normalized.length,
      });
    } catch (e) { /* silent */ }
  }

  console.log(`[Queue] bulk total added: ${allResults.added}, skipped: ${allResults.skipped}, notFound: ${allResults.notFound.length}, total: ${allResults.total_items}, aborted: ${allResults.aborted}`);

  let errorMsg = null;
  if (allResults.errors.length > 0) {
    errorMsg = allResults.errors[0];
  } else if (allResults.notFound.length > 0 && allResults.added === 0 && allResults.skipped === 0) {
    const nf = allResults.notFound;
    errorMsg = `${nf.length} peserta tidak ditemukan di server: ` +
               nf.slice(0, 3).join(', ') + (nf.length > 3 ? ', …' : '');
  }

  return {
    success: allResults.added > 0 || allResults.skipped > 0,
    data: allResults,
    error: errorMsg,
  };
}

export function removeFromSignatureQueue(pesertaNama) {
  return callApi('removeFromSignatureQueue', { peserta_nama: pesertaNama }, 'POST', QUEUE_TIMEOUT_MS);
}

export function clearSignatureQueue() {
  return callApi('clearSignatureQueue', {}, 'POST', QUEUE_TIMEOUT_MS);
}

// ============================================================
// TIM INSTRUKTUR
// ============================================================
export function getTimInstrukturList() { return callApi('getTimInstrukturList', {}, 'GET'); }
export function addTimInstruktur(params) { return callApi('addTimInstruktur', params, 'POST'); }
export function updateTimInstruktur(params) { return callApi('updateTimInstruktur', params, 'POST'); }
export function deleteTimInstruktur(id) { return callApi('deleteTimInstruktur', { id }, 'POST'); }
export function reorderTimInstruktur(orders) { return callApi('reorderTimInstruktur', { orders }, 'POST'); }

// ============================================================
// RTL
// ============================================================
export function getRTLTasks(pesertaIdOrParams) {
  return callApi('getRTLTasks', toParams(pesertaIdOrParams, 'pesertaId'), 'GET');
}
export function addRTLTask(params) { return callApi('addRTLTask', params, 'POST'); }
export function updateRTLTask(params) { return callApi('updateRTLTask', params, 'POST'); }
export function deleteRTLTask(id) { return callApi('deleteRTLTask', { id }, 'POST'); }
export function approveRTLTask(id) { return callApi('approveRTLTask', { id }, 'POST'); }
export function approveAllRTL(pesertaIdOrParams) {
  return callApi('approveAllRTL', toParams(pesertaIdOrParams, 'pesertaId'), 'POST');
}
export function getRTLStatus(pesertaIdOrParams) {
  return callApi('getRTLStatus', toParams(pesertaIdOrParams, 'pesertaId'), 'GET');
}
export function submitRTLAttachment(taskId, fileData, fileName) {
  return callApi('submitRTLAttachment', { taskId, fileData, fileName }, 'POST');
}
export function getRTLAttachments(taskId) {
  return callApi('getRTLAttachments', { taskId }, 'GET');
}

// ============================================================
// ANGKATAN / LOKASI PKD & GALERI ANGKATAN
// ============================================================
export function getAngkatanPKDList() { return callApi('getAngkatanPKDList', {}, 'GET'); }
export function getAngkatanPKDWithCount() { return callApi('getAngkatanPKDWithCount', {}, 'GET'); }
export function getAngkatanDetail(namaOrId) {
  const params = {};
  const str = String(namaOrId || '').trim();
  if (/^\d+$/.test(str)) { params.id = str; params.lokasiId = str; }
  else { params.nama = str; }
  return callApi('getAngkatanDetail', params, 'GET');
}
export function addAngkatanPKD(nama, tahun, status, lokasi, tglMulai, tglSelesai) {
  return callApi('addAngkatanPKD', {
    nama: String(nama || '').trim(),
    tahun: tahun || new Date().getFullYear(),
    status: status || 'aktif',
    lokasi: lokasi || String(nama || '').trim(),
    tanggal_mulai: tglMulai || '',
    tanggal_selesai: tglSelesai || '',
  }, 'POST');
}
export function updateAngkatanPKD(data) { return callApi('updateAngkatanPKD', data, 'POST'); }
export function deleteAngkatanPKD(id) { return callApi('deleteAngkatanPKD', { id }, 'POST'); }

export function getAngkatanImages(angkatanId) {
  return callApi('getAngkatanImages', toParams(angkatanId, 'angkatan_id'), 'GET');
}
export function uploadAngkatanImage(params) {
  return callApi('uploadAngkatanImage', params, 'POST', BULK_TIMEOUT_MS);
}
export function deleteAngkatanImage(id) {
  return callApi('deleteAngkatanImage', { id }, 'POST');
}
export function reorderAngkatanImages(angkatanId, order) {
  return callApi('reorderAngkatanImages', { angkatan_id: angkatanId, order }, 'POST');
}

export const getLokasiPKDList = getAngkatanPKDList;
export const getLokasiPKDWithCount = getAngkatanPKDWithCount;
export const addLokasiPKD = (nama) => addAngkatanPKD(nama);
export const deleteLokasiPKD = deleteAngkatanPKD;

// ============================================================
// MEMBER
// ============================================================
export function getMemberData(username) { return callApi('getMemberData', { username }, 'GET'); }
export function updateMemberProfile(username, data) {
  return callApi('updateMemberProfile', { username, ...data }, 'POST');
}
export function getMemberSkrining(params) { return callApi('getMemberSkrining', params, 'GET'); }
export function getMemberAbsensi(params) { return callApi('getMemberAbsensi', params, 'GET'); }
export function getMemberSertifikat(params) { return callApi('getMemberSertifikat', params, 'GET'); }
export function getMemberUsername(params) { return callApi('getMemberUsername', params, 'GET'); }
export function verifyMemberForgot(params) { return callApi('verifyMemberForgot', params, 'GET'); }
export function resetMemberPassword(params) { return callApi('resetMemberPassword', params, 'POST'); }

// ============================================================
// SETTINGS
// ============================================================
export function getQuizSettings() { return callApi('getQuizSettings', {}, 'GET'); }
export function setQuizSettings(params) { return callApi('setQuizSettings', params, 'POST'); }
export function saveQuizSettings(params) { return callApi('saveQuizSettings', params, 'POST'); }
export function getLoginMode() { return callApi('getLoginMode', {}, 'GET'); }
export function setLoginMode(enabled) { return callApi('setLoginMode', { enabled }, 'POST'); }
export function getPublicVisibility() { return callApi('getPublicVisibility', {}, 'GET'); }
export function setPublicVisibility(data) { return callApi('setPublicVisibility', { data }, 'POST'); }
export function getPKDLokasi() { return callApi('getPKDLokasi', {}, 'GET'); }
export function setPKDLokasi(lokasi) { return callApi('setPKDLokasi', { lokasi }, 'POST'); }
export function getFormSettings() { return callApi('getFormSettings', {}, 'GET'); }
export function setFormSettings(fields) { return callApi('setFormSettings', { fields }, 'POST'); }
export function getRealtimeSetting() { return callApi('getRealtimeSetting', {}, 'GET'); }
export function setRealtimeSetting(enabled) { return callApi('setRealtimeSetting', { enabled }, 'POST'); }
export function getDashboardStats() { return callApi('getDashboardStats', {}, 'GET'); }

// ============================================================
// MISC
// ============================================================
export function submitKontak(nama, email, pesan, username, role, ip) {
  return callApi('submitKontak', { nama, email, pesan, username, role, ip }, 'POST');
}
export function migrateSettingsBooleans() { return callApi('migrateSettingsBooleans', {}, 'POST'); }
export function debugVerifyPassword(username, password) {
  return callApi('debugVerifyPassword', { username, password }, 'GET');
}
export function auditAllPasswords() { return callApi('auditAllPasswords', {}, 'GET'); }
export function repairHashes(params) { return callApi('repairHashes', params, 'POST'); }

export async function getSesiAbsenById(id) {
  const res = await getSesiAbsen();
  const list = Array.isArray(res) ? res : (res?.data || []);
  return list.find(s => String(s.id) === String(id)) || null;
}

export async function getPesertaByStatus(status) {
  return await getPesertaList({ status });
}

export function unreadNotifCount() {
  try {
    const raw = safeLocalGet('pkd_notif_read_ids');
    if (!raw) return 0;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.length : 0;
  } catch (e) { return 0; }
}

// ============================================================
// AUTO-INIT
// ============================================================
if (typeof document !== 'undefined') {
  try { loadAuthState(); } catch (e) { console.warn('[API] Auto-init loadAuthState failed:', e); }
}

console.log(
  `%c API v30.1.4 — Full Fix (Timeout + Cache Guard + TTD Error Propagation) ✅ `,
  'background:#16a34a;color:#fff;padding:4px 8px;border-radius:4px;font-weight:600;'
);