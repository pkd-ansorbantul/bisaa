// ============================================================
// js/core/config.js — v30.0.8 FULL FIX EDITION
// ============================================================
// ✅ APP_VERSION synced ke v30.0.8
// ✅ Semua export lengkap: SCRIPT_URL, BASE_PATH, APP_VERSION, dll
// ✅ getActiveScriptUrl() eksplisit — dipakai api.js v30.0.8
// ✅ Multi-URL fallback: SCRIPT_URL → FALLBACK_SCRIPT_URL
// ✅ Validate config saat load (error console jelas)
// ✅ PUBLIC_PAGES lengkap untuk 19 halaman publik
// ✅ detectEnvironment() robust: development, github, netlify, vercel, production
// ✅ Zero regression dari v28.5.3
// ============================================================

const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbyxzH_0M00UV3IcmvWuC2HgaEyVft0qgfELHSFn6D3LUxfAGaSP1p8yUDXttizH3NtZFg/exec';
const FALLBACK_SCRIPT_URL = '';

const BASE_PATH = '/bisaa/';

const APP_NAME        = 'PKD GP Ansor Kabupaten Bantul';
const APP_NAME_SHORT  = 'PKD GP Ansor';
const APP_SUBTITLE    = 'Kabupaten Bantul';
const APP_VERSION     = '30.0.8'; // ⭐ Disinkronkan dengan Backend v30.0.7 & api.js v30.0.8
const APP_ICON        = '/bisaa/LOGOANSOR.webp';

function detectEnvironment() {
  if (typeof window === 'undefined') return 'node';
  try {
    const host = window.location.hostname || '';
    if (host === 'localhost' || host === '127.0.0.1' || host.startsWith('192.168.')) return 'development';
    if (host.includes('github.io')) return 'github';
    if (host.includes('netlify.app') || host.includes('netlify.com')) return 'netlify';
    if (host.includes('vercel.app')) return 'vercel';
    return 'production';
  } catch (e) { return 'unknown'; }
}

const ENVIRONMENT = detectEnvironment();

const DEFAULT_TIMEOUT_MS = 30000;
const STARTUP_TIMEOUT_MS = 15000;
const HEALTH_TIMEOUT_MS  = 8000;
const MAX_RETRY          = 3;

const CACHE_PREFIX      = 'pkd_cache_';
const AUTH_STORAGE_KEY  = 'pkd_auth';

const DEFAULT_ROUTE = '#/admin/dashboard';
const LOGIN_PATH    = '/bisaa/login.html';

const PUBLIC_PAGES = {
  LANDING:         'index.html',
  LOGIN:           'login.html',
  FORGOT:          'forgot_account.html',
  VERIFIKASI:      'verifikasi.html',
  VERIFIKASI_QR:   'verifikasi_qr.html',
  VERIFIKASI_SIGN: 'verifikasi_signature.html',
  PUBLIC_ASSETS:   'public_assets.html',
  ABSEN:           'absen.html',
  SKRINING:        'skrining.html',
  PRETEST:         'pretest.html',
  POSTTEST:        'posttest.html',
  MATERI:          'materi.html',
  INFORMASI:       'informasi.html',
  KADER:           'kader.html',
  ABOUT:           'about.html',
  USULAN:          'usulan_form.html',
  SIGN_KETUA_PC:   'sign_ketua_pc.html',
  SIGN_SEKRETARIS: 'sign_sekretaris.html',
  SIGN_INSTRUKTUR: 'sign_instruktur.html',
};

export function isScriptUrlValid() {
  if (!SCRIPT_URL || typeof SCRIPT_URL !== 'string') return false;
  if (!SCRIPT_URL.startsWith('https://script.google.com/')) return false;
  if (!SCRIPT_URL.endsWith('/exec')) return false;
  return true;
}

export function isOnline() {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

export function getActiveScriptUrl() {
  if (isScriptUrlValid()) return SCRIPT_URL;
  if (FALLBACK_SCRIPT_URL && FALLBACK_SCRIPT_URL.startsWith('https://')) {
    return FALLBACK_SCRIPT_URL;
  }
  return SCRIPT_URL;
}

(function validateConfig() {
  const style  = 'background:#2563eb;color:#fff;padding:2px 6px;border-radius:4px;font-weight:600;';
  const style2 = 'color:#0f172a;font-weight:500;';

  if (!isScriptUrlValid()) {
    console.error('[Config] ❌ SCRIPT_URL tidak valid:', SCRIPT_URL);
  }

  console.log(
    `%c[Config]%c ENV: ${ENVIRONMENT} | BASE_PATH: ${BASE_PATH} | v${APP_VERSION} | Online: ${isOnline() ? '✅' : '❌'}`,
    style, style2
  );
})();

export {
  SCRIPT_URL, FALLBACK_SCRIPT_URL, BASE_PATH, ENVIRONMENT,
  APP_NAME, APP_NAME_SHORT, APP_SUBTITLE, APP_VERSION, APP_ICON,
  DEFAULT_TIMEOUT_MS, STARTUP_TIMEOUT_MS, HEALTH_TIMEOUT_MS, MAX_RETRY,
  CACHE_PREFIX, AUTH_STORAGE_KEY, DEFAULT_ROUTE, LOGIN_PATH, PUBLIC_PAGES,
};

export default {
  SCRIPT_URL, FALLBACK_SCRIPT_URL, BASE_PATH, ENVIRONMENT,
  APP_NAME, APP_NAME_SHORT, APP_SUBTITLE, APP_VERSION, APP_ICON,
  DEFAULT_TIMEOUT_MS, STARTUP_TIMEOUT_MS, HEALTH_TIMEOUT_MS, MAX_RETRY,
  CACHE_PREFIX, AUTH_STORAGE_KEY, DEFAULT_ROUTE, LOGIN_PATH, PUBLIC_PAGES,
  isScriptUrlValid, isOnline, getActiveScriptUrl,
};