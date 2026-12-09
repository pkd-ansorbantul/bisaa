// ============================================================
// js/core/public-form-cache.js — v28.5.5
// Orchestrator singleton untuk peserta_public_bootstrap cache.
// Menggunakan createPublicCache (public-cache.js) sebagai engine SWR.
//
// Tujuan:
//   1. Singleton per cacheKey — mencegah duplikasi instance di
//      index.html (prefetch) & peserta.html (boot).
//   2. API bersih untuk halaman Peserta (Publik).
//   3. Backward compatible — tidak wajib dipakai.
//
// Import:
//   import { PKDPublicCache } from '/bisaa/js/core/public-form-cache.js';
//
// Global fallback: window.PKDPublicCache (hanya jika belum ada)
// ============================================================
// CHANGELOG v28.5.5 (dari v28.5.2):
//   ✅ IMPROVE: Lazy instance creation — tidak buat instance saat import
//   ✅ IMPROVE: onData(cb, {replay}) — replay cache untuk late subscriber
//   ✅ IMPROVE: open({render, onError, forceRefresh}) — flow lengkap
//   ✅ IMPROVE: attachPrefetch — multi-element + lazy trigger
//   ✅ IMPROVE: configure({verbose}) — toggle logging runtime
//   ✅ IMPROVE: getLastData() / getLastMeta() — debug & late consumer
//   ✅ IMPROVE: isReady() / isDestroyed() — state query
//   ✅ IMPROVE: destroy() — idempotent, auto-recreate on next call
//   ✅ FIX: Tidak override window.PKDPublicCache jika sudah ada
//   ✅ FIX: Graceful fallback jika createPublicCache undefined
//   ✅ FIX: Semua method no-op safe jika instance gagal dibuat
//   ✅ GUARD: Zero top-level side-effects (no fetch, no instance)
// ============================================================

import { createPublicCache } from './public-cache.js';

// ============================================================
//   KONFIGURASI DEFAULT
//   ⚠️ cacheKey HARUS identik dengan index.html prefetch
//      & peserta.html consumer.
// ============================================================
const VERSION = '28.5.5';
const DEFAULT_CACHE_KEY = 'peserta_public_bootstrap';
const DEFAULT_ACTION = 'getPublicBootstrap';
const DEFAULT_TTL_MS = 10 * 60 * 1000;            // 10 menit
const DEFAULT_MAX_AGE_MS = 60 * 60 * 1000;        // 1 jam

// ============================================================
//   STATE
// ============================================================
let _instance = null;
let _lastData = null;
let _lastMeta = null;
const _subscribers = new Set();
let _verbose = false;
const _prefetchCleanups = [];

// ============================================================
//   LOGGING
// ============================================================
function _log() {
  if (!_verbose) return;
  try {
    const args = Array.prototype.slice.call(arguments);
    args.unshift('[PublicFormCache]');
    console.log.apply(console, args);
  } catch (e) { /* silent */ }
}

function _logWarn() {
  try {
    const args = Array.prototype.slice.call(arguments);
    args.unshift('[PublicFormCache]');
    console.warn.apply(console, args);
  } catch (e) { /* silent */ }
}

// ============================================================
//   NOTIFY SUBSCRIBERS
// ============================================================
function _notifySubscribers(data, meta) {
  if (_subscribers.size === 0) return;

  _subscribers.forEach(fn => {
    try { fn(data, meta); }
    catch (e) {
      _logWarn('Subscriber error:', e && e.message ? e.message : e);
    }
  });
}

// ============================================================
//   INSTANCE FACTORY (LAZY)
// ============================================================
function _createInstance() {
  // Guard: dependency available?
  if (typeof createPublicCache !== 'function') {
    _logWarn('createPublicCache tidak tersedia — cache dinonaktifkan');
    return null;
  }

  let inst = null;

  try {
    inst = createPublicCache({
      cacheKey: DEFAULT_CACHE_KEY,
      action: DEFAULT_ACTION,
      params: {},
      ttlMs: DEFAULT_TTL_MS,
      maxAgeMs: DEFAULT_MAX_AGE_MS,
      verbose: false,
      autoBackgroundRefresh: true,
      enableCrossTab: true,
      render: (data, meta) => {
        _lastData = data;
        _lastMeta = meta;
        _notifySubscribers(data, meta);
      },
      onChange: (data, meta) => {
        // Render sudah dipanggil sebelumnya untuk cache/network/cross-tab.
        // onChange hanya update state — subscriber sudah ter-notify via render.
        _lastData = data;
        _lastMeta = meta;
      },
      onError: (err) => {
        _logWarn('Engine error:', err && err.message ? err.message : err);
      },
    });
  } catch (e) {
    _logWarn('Gagal membuat instance:', e && e.message ? e.message : e);
    return null;
  }

  if (!inst) {
    _logWarn('createPublicCache mengembalikan null — cache tidak aktif');
  }

  return inst;
}

function _getInstance() {
  // Destroyed instance → recreate
  if (_instance && typeof _instance.isDestroyed === 'function' && _instance.isDestroyed()) {
    _instance = null;
  }

  // Lazy create
  if (!_instance) {
    _instance = _createInstance();
  }

  return _instance;
}

// ============================================================
//   PUBLIC API
// ============================================================
export const PKDPublicCache = {

  // ----------------------------------------------------------
  //   METADATA
  // ----------------------------------------------------------
  VERSION,
  getCacheKey() { return DEFAULT_CACHE_KEY; },
  getAction() { return DEFAULT_ACTION; },

  // ----------------------------------------------------------
  //   configure({verbose})
  //   Toggle logging runtime. Default: silent.
  // ----------------------------------------------------------
  configure(options = {}) {
    if (typeof options.verbose === 'boolean') {
      _verbose = options.verbose;
    }
    return { verbose: _verbose };
  },

  // ----------------------------------------------------------
  //   onData(callback, {replay})
  //   Subscribe ke setiap render (cache/network/cross-tab).
  //   Jika replay !== false dan cache tersedia → callback
  //   langsung dipanggil dengan data cache saat subscribe.
  //
  //   Return: unsubscribe function.
  // ----------------------------------------------------------
  onData(callback, options = {}) {
    if (typeof callback !== 'function') {
      _logWarn('onData: callback harus function');
      return () => {};
    }

    _subscribers.add(callback);

    // Replay cache untuk late subscriber (opsional, default: true)
    if (options.replay !== false) {
      try {
        const inst = _getInstance();
        if (inst) {
          const cached = inst.readCache();
          if (cached && cached.data !== undefined && cached.data !== null) {
            try {
              callback(cached.data, {
                source: 'replay',
                changed: false,
                hash: cached.hash || '',
                timestamp: Date.now(),
                ageMs: cached.ageMs || 0,
              });
            } catch (e) {
              _logWarn('onData replay callback error:', e && e.message ? e.message : e);
            }
          }
        }
      } catch (e) { /* silent */ }
    }

    return () => {
      _subscribers.delete(callback);
    };
  },

  // ----------------------------------------------------------
  //   open({render, onError, forceRefresh})
  //   Boot cache + subscribe render + render dari cache/network.
  //
  //   Return: Promise<{success, changed?, hash?, error?}>
  // ----------------------------------------------------------
  async open(options = {}) {
    const { render, onError, forceRefresh = false } = options || {};

    // Subscribe tanpa replay — boot() akan handle first render
    let unsubscribe = null;
    if (typeof render === 'function') {
      unsubscribe = PKDPublicCache.onData(render, { replay: false });
    }

    const inst = _getInstance();
    if (!inst) {
      if (typeof onError === 'function') {
        try { onError(new Error('Cache instance unavailable')); }
        catch (e) { /* silent */ }
      }
      return { success: false, error: 'Cache instance unavailable' };
    }

    try {
      const result = forceRefresh
        ? await inst.forceRefresh()
        : await inst.boot();

      return Object.assign({ success: true }, result || {});
    } catch (e) {
      _logWarn('open error:', e && e.message ? e.message : e);
      if (typeof onError === 'function') {
        try { onError(e); }
        catch (err) { /* silent */ }
      }
      return { success: false, error: e && e.message ? e.message : String(e) };
    }
    // Note: unsubscribe tidak dipanggil otomatis — caller bisa menyimpan
    // return dari onData(render) secara terpisah jika ingin cleanup manual.
    // Untuk kasus umum, biarkan subscriber aktif agar onChange tetap jalan.
    void unsubscribe;
  },

  // ----------------------------------------------------------
  //   prefetch()
  //   Warm cache tanpa subscribe. Fire-and-forget.
  //   Aman dipanggil berulang — kalau cache sudah ada, tidak fetch.
  // ----------------------------------------------------------
  prefetch() {
    const inst = _getInstance();
    if (!inst) return;
    try {
      const cached = inst.readCache();
      if (cached) {
        _log('prefetch: cache sudah ada, skip');
        return;
      }
      inst.boot().catch(err => {
        _logWarn('prefetch error:', err && err.message ? err.message : err);
      });
    } catch (e) {
      _logWarn('prefetch exception:', e && e.message ? e.message : e);
    }
  },

  // ----------------------------------------------------------
  //   readCache()
  //   Baca data cache saat ini (sync).
  //   Return: { data, hash, timestamp, ageMs } | null
  // ----------------------------------------------------------
  readCache() {
    const inst = _getInstance();
    if (!inst) return null;
    try { return inst.readCache(); }
    catch (e) {
      _logWarn('readCache error:', e && e.message ? e.message : e);
      return null;
    }
  },

  // ----------------------------------------------------------
  //   invalidate()
  //   Hapus cache lokal (localStorage). Server cache tetap.
  // ----------------------------------------------------------
  invalidate() {
    const inst = _getInstance();
    if (!inst) return;
    try { inst.clearCache(); }
    catch (e) { _logWarn('invalidate error:', e && e.message ? e.message : e); }
  },

  // ----------------------------------------------------------
  //   afterSubmit()
  //   Wajib dipanggil SETELAH submit form peserta berhasil.
  //   Invalidate cache lokal + refresh di belakang layar.
  // ----------------------------------------------------------
  async afterSubmit() {
    PKDPublicCache.invalidate();
    const inst = _getInstance();
    if (!inst) return { success: false };
    try {
      const result = await inst.forceRefresh();
      return Object.assign({ success: true }, result || {});
    } catch (e) {
      _logWarn('afterSubmit refresh error:', e && e.message ? e.message : e);
      return { success: false, error: e && e.message ? e.message : String(e) };
    }
  },

  // ----------------------------------------------------------
  //   forceRefresh()
  //   Paksa fetch fresh dari server, bypass cache.
  // ----------------------------------------------------------
  forceRefresh() {
    const inst = _getInstance();
    if (!inst) return Promise.resolve({ skipped: true });
    try {
      return Promise.resolve(inst.forceRefresh());
    } catch (e) {
      _logWarn('forceRefresh error:', e && e.message ? e.message : e);
      return Promise.resolve({ error: e && e.message ? e.message : String(e) });
    }
  },

  // ----------------------------------------------------------
  //   getStats()
  //   Untuk debugging.
  // ----------------------------------------------------------
  getStats() {
    const inst = _getInstance();
    if (!inst) return null;
    try { return inst.getStats(); }
    catch (e) { return null; }
  },

  // ----------------------------------------------------------
  //   getLastData() / getLastMeta()
  //   Data & meta render terakhir (untuk late consumer).
  // ----------------------------------------------------------
  getLastData() { return _lastData; },
  getLastMeta() { return _lastMeta ? Object.assign({}, _lastMeta) : null; },

  // ----------------------------------------------------------
  //   isReady()
  //   Cek apakah cache sudah ada (data tersedia).
  // ----------------------------------------------------------
  isReady() {
    const cached = PKDPublicCache.readCache();
    return !!(cached && cached.data !== undefined && cached.data !== null);
  },

  // ----------------------------------------------------------
  //   isDestroyed()
  //   Cek apakah instance dalam keadaan destroyed.
  // ----------------------------------------------------------
  isDestroyed() {
    if (!_instance) return false; // not created yet = not destroyed
    return typeof _instance.isDestroyed === 'function'
      ? _instance.isDestroyed()
      : false;
  },

  // ----------------------------------------------------------
  //   attachPrefetch(selectorOrElement)
  //   Pasang listener hover/touch/focus → prefetch().
  //   Return: cleanup function.
  //
  //   Contoh:
  //     const cleanup = PKDPublicCache.attachPrefetch('[data-prefetch-target="peserta"]');
  //     window.addEventListener('beforeunload', cleanup);
  // ----------------------------------------------------------
  attachPrefetch(selectorOrElement) {
    let elements = [];
    try {
      if (typeof selectorOrElement === 'string') {
        elements = Array.from(document.querySelectorAll(selectorOrElement));
      } else if (selectorOrElement instanceof Element) {
        elements = [selectorOrElement];
      } else if (selectorOrElement && typeof selectorOrElement.length === 'number') {
        elements = Array.from(selectorOrElement);
      }
    } catch (e) {
      _logWarn('attachPrefetch selector error:', e && e.message ? e.message : e);
      return () => {};
    }

    if (elements.length === 0) {
      _logWarn('attachPrefetch: no element matched:', selectorOrElement);
      return () => {};
    }

    const localCleanups = [];

    elements.forEach(el => {
      if (!el || !el.addEventListener) return;

      let triggered = false;
      const handler = () => {
        // Hanya trigger sekali per element lifecycle (hemat)
        if (triggered) return;
        triggered = true;
        PKDPublicCache.prefetch();
      };

      el.addEventListener('mouseenter', handler, { passive: true });
      el.addEventListener('touchstart', handler, { passive: true });
      el.addEventListener('focus', handler, { passive: true });

      localCleanups.push(() => {
        el.removeEventListener('mouseenter', handler);
        el.removeEventListener('touchstart', handler);
        el.removeEventListener('focus', handler);
      });
    });

    const cleanup = function cleanup() {
      localCleanups.forEach(fn => {
        try { fn(); } catch (e) { /* silent */ }
      });
      // Remove from global registry
      const idx = _prefetchCleanups.indexOf(cleanup);
      if (idx !== -1) _prefetchCleanups.splice(idx, 1);
    };

    _prefetchCleanups.push(cleanup);
    _log('attachPrefetch: ' + elements.length + ' element(s)');

    return cleanup;
  },

  // ----------------------------------------------------------
  //   destroy()
  //   Cleanup — destroy instance + clear subscribers + prefetch.
  //   Idempotent. Instance akan dibuat ulang pada pemanggilan
  //   method berikutnya (lazy recreate).
  // ----------------------------------------------------------
  destroy() {
    // Cleanup prefetch listeners
    _prefetchCleanups.slice().forEach(fn => {
      try { fn(); } catch (e) { /* silent */ }
    });
    _prefetchCleanups.length = 0;

    // Destroy engine instance
    if (_instance) {
      try { _instance.destroy(); }
      catch (e) { _logWarn('destroy error:', e && e.message ? e.message : e); }
      _instance = null;
    }

    // Clear subscribers & state
    _subscribers.clear();
    _lastData = null;
    _lastMeta = null;

    _log('Destroyed');
  },
};

// ============================================================
//   GLOBAL FALLBACK
//   Hanya set jika belum ada — hindari override.
// ============================================================
if (typeof window !== 'undefined' && !window.PKDPublicCache) {
  window.PKDPublicCache = PKDPublicCache;
}

// ============================================================
//   EXPORT DEFAULT
// ============================================================
export default PKDPublicCache;

// ============================================================
//   STARTUP LOG (hanya jika verbose, default silent)
// ============================================================
if (_verbose) {
  _log('v' + VERSION + ' loaded — cacheKey=' + DEFAULT_CACHE_KEY + ', action=' + DEFAULT_ACTION);
}