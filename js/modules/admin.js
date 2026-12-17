// ============================================================
// js/modules/admin.js — v30.0.6 FULL FIX (ANGKATAN PKD EDITION)
// GitHub Pages /bisaa/ Edition
// ============================================================
// CHANGELOG v30.0.6 (dari v30.0.5):
//   🔥 FIX: loadBatch() teruskan BATCH_TIMEOUT_MS ke apiGetBootstrapData(timeoutMs)
//   🔥 FIX: loadBatch() validasi payload plain object sebelum menimpa STATE
//   🔥 FIX: loadBatch() hanya menimpa key yang memang hadir & valid (anti wipe)
//   🔥 FIX: loadBatch() log mencakup skrining, pretest, posttest, kader, dll.
//   🔥 FIX: loadParallel() satukan peserta/sesi/alumni ke batch throttling (BATCH_SIZE=2)
//   🔥 FIX: loadParallel() simpan error asli & stop rapi saat circuit breaker terbuka
//   🔥 FIX: loadParallel() normalisasi setting top-level maupun nested data
//   🔥 FIX: hasData() & getPartialStats() hitung seluruh entitas utama
//   🔥 FIX: _performLoad() tidak update lastSync jika gagal total & jatuh ke cache
//   🔥 FIX: CRUD Angkatan PKD hapus double refresh (refreshAngkatanPKD + _refresh)
//   🔥 FIX: getState() kembalikan shallow copy agar STATE tidak termutasi langsung
//   ✅ KEEP: Semua export & CRUD wrapper v30.0.5 (zero regression)
// ============================================================

import {
  getBootstrapData        as apiGetBootstrapData,
  getPesertaList          as apiGetPesertaList,
  getSesiAbsen            as apiGetSesiAbsen,
  getMateriList           as apiGetMateriList,
  getSkriningResponses    as apiGetSkriningResponses,
  getPretestResponses     as apiGetPretestResponses,
  getPosttestResponses    as apiGetPosttestResponses,
  getAlumniList           as apiGetAlumniList,
  getKaderList            as apiGetKaderList,
  getInfoList             as apiGetInfoList,
  getAbsensiResponses     as apiGetAbsensiResponses,
  getUploadedCertificates as apiGetUploadedCertificates,
  getAllDigitalApprovals  as apiGetAllDigitalApprovals,
  getAssetList            as apiGetAssetList,
  getFolders              as apiGetFolders,
  getUsulanList           as apiGetUsulanList,
  getRTLTasks             as apiGetRTLTasks,
  getTimInstrukturList    as apiGetTimInstrukturList,
  getQuizSettings         as apiGetQuizSettings,
  getLoginMode            as apiGetLoginMode,
  getPublicVisibility     as apiGetPublicVisibility,
  getPKDLokasi            as apiGetPKDLokasi,
  getFormSettings         as apiGetFormSettings,
  getRealtimeSetting      as apiGetRealtimeSetting,
  getCircuitState         as apiGetCircuitState,
  getAngkatanPKDWithCount as apiGetAngkatanPKDWithCount,
  getAngkatanDetail       as apiGetAngkatanDetail,
  addAngkatanPKD          as apiAddAngkatanPKD,
  updateAngkatanPKD       as apiUpdateAngkatanPKD,
  deleteAngkatanPKD       as apiDeleteAngkatanPKD,
} from '../core/api.js';

// ============================================================
//   CONSTANTS (v30.0.6 — TUNED FOR APPS SCRIPT)
// ============================================================
const TTL_FRESH_MS             = 3000;
const BATCH_TIMEOUT_MS         = 60000;
const BATCH_SIZE               = 2;
const BATCH_DELAY_MS           = 1000;
const PARALLEL_TASK_TIMEOUT_MS = 30000;
const FALLBACK_DELAY_MS        = 1500;
const MUTATION_REFRESH         = true;

const EXPECTED_ARRAY_KEYS = [
  'peserta', 'sesi', 'materi', 'skrining', 'pretest', 'posttest',
  'alumni', 'kader', 'informasi', 'absensi', 'sertifikat',
  'digitalApprovals', 'asset', 'folders', 'usulan', 'rtl',
  'timInstruktur', 'angkatanPKDList',
];

// ============================================================
//   STATE
// ============================================================
const STATE = {
  peserta: [],
  sesi: [],
  materi: [],
  skrining: [],
  pretest: [],
  posttest: [],
  alumni: [],
  kader: [],
  informasi: [],
  absensi: [],
  sertifikat: [],
  digitalApprovals: [],
  asset: [],
  folders: [],
  usulan: [],
  rtl: [],
  timInstruktur: [],

  angkatanPKDList: [],
  activeAngkatan: null,

  quizSettings: {},
  loginMode: { enabled: false },
  publicVisibility: {},
  pkdLokasi: '',
  formSettings: [],
  realtime: { enabled: false },

  isLoading: false,
  lastSync: 0,
  lastError: null,
  lastSyncSource: null,
  lastSyncDurationMs: 0,
  partialErrors: [],
};

// ============================================================
//   INTERNAL — PROMISE TRACKING (anti race condition)
// ============================================================
let currentLoadPromise = null;
let queuedForceRefresh = null;

// ============================================================
//   SUBSCRIBERS (pub/sub)
// ============================================================
const subscribers = new Set();

export function subscribe(fn) {
  if (typeof fn !== 'function') return () => {};
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

function notifySubscribers(type = 'all') {
  const snapshot = getState();
  subscribers.forEach(fn => {
    try { fn(type, snapshot); }
    catch (e) { console.warn('[AdminModule] Subscriber error:', e); }
  });
}

// ============================================================
//   GETTERS (v30.0.6 — SAFE ARRAY GUARDS)
// ============================================================
export function getState()              { return { ...STATE }; }
export function getPesertaList()        { if (!Array.isArray(STATE.peserta)) STATE.peserta = []; return STATE.peserta; }
export function getSesiList()           { if (!Array.isArray(STATE.sesi)) STATE.sesi = []; return STATE.sesi; }
export function getMateriList()         { if (!Array.isArray(STATE.materi)) STATE.materi = []; return STATE.materi; }
export function getSkriningList()       { if (!Array.isArray(STATE.skrining)) STATE.skrining = []; return STATE.skrining; }
export function getPretestList()        { if (!Array.isArray(STATE.pretest)) STATE.pretest = []; return STATE.pretest; }
export function getPosttestList()       { if (!Array.isArray(STATE.posttest)) STATE.posttest = []; return STATE.posttest; }
export function getAlumniList()         { if (!Array.isArray(STATE.alumni)) STATE.alumni = []; return STATE.alumni; }
export function getKaderList()          { if (!Array.isArray(STATE.kader)) STATE.kader = []; return STATE.kader; }
export function getInformasiList()      { if (!Array.isArray(STATE.informasi)) STATE.informasi = []; return STATE.informasi; }
export function getAbsensiList()        { if (!Array.isArray(STATE.absensi)) STATE.absensi = []; return STATE.absensi; }
export function getSertifikatList()     { if (!Array.isArray(STATE.sertifikat)) STATE.sertifikat = []; return STATE.sertifikat; }
export function getDigitalApprovals()   { if (!Array.isArray(STATE.digitalApprovals)) STATE.digitalApprovals = []; return STATE.digitalApprovals; }
export function getAssetList()          { if (!Array.isArray(STATE.asset)) STATE.asset = []; return STATE.asset; }
export function getFolders()            { if (!Array.isArray(STATE.folders)) STATE.folders = []; return STATE.folders; }
export function getUsulanList()         { if (!Array.isArray(STATE.usulan)) STATE.usulan = []; return STATE.usulan; }
export function getRTLList()            { if (!Array.isArray(STATE.rtl)) STATE.rtl = []; return STATE.rtl; }
export function getTimInstruktur()      { if (!Array.isArray(STATE.timInstruktur)) STATE.timInstruktur = []; return STATE.timInstruktur; }

// Alias
export function getTimInstrukturList()  { return getTimInstruktur(); }
export function getInfoList()           { return getInformasiList(); }

export function getQuizSettings()       { return STATE.quizSettings || {}; }
export function getLoginMode()          { return STATE.loginMode || { enabled: false }; }
export function getPublicVisibility()   { return STATE.publicVisibility || {}; }
export function getPKDLokasi()          { return STATE.pkdLokasi || ''; }
export function getFormSettings()       { if (!Array.isArray(STATE.formSettings)) STATE.formSettings = []; return STATE.formSettings; }
export function getRealtimeSetting()    { return STATE.realtime || { enabled: false }; }

export function getAngkatanPKDList()    { if (!Array.isArray(STATE.angkatanPKDList)) STATE.angkatanPKDList = []; return STATE.angkatanPKDList; }
export function getActiveAngkatan()     { return STATE.activeAngkatan; }

export function getAngkatanByName(nama) {
  if (!nama) return null;
  const target = String(nama).trim().toLowerCase();
  return getAngkatanPKDList().find(a =>
    String(a.nama || '').trim().toLowerCase() === target
  ) || null;
}

export function getAngkatanById(id) {
  if (!id) return null;
  return getAngkatanPKDList().find(a =>
    String(a.id) === String(id)
  ) || null;
}

export function getPesertaById(id) {
  if (!id) return null;
  return getPesertaList().find(p => String(p.id) === String(id)) || null;
}

// ============================================================
//   HELPER — TOTAL ENTITIES
// ============================================================
function _countTotalEntities() {
  return (
    getPesertaList().length +
    getSesiList().length +
    getMateriList().length +
    getSkriningList().length +
    getPretestList().length +
    getPosttestList().length +
    getAlumniList().length +
    getKaderList().length +
    getInformasiList().length +
    getAbsensiList().length +
    getSertifikatList().length +
    getDigitalApprovals().length +
    getAssetList().length +
    getRTLList().length +
    getUsulanList().length +
    getTimInstruktur().length +
    getAngkatanPKDList().length
  );
}

// ============================================================
//   STATS
// ============================================================
export function getStats() {
  return {
    totalPeserta:           getPesertaList().length,
    totalSesi:              getSesiList().length,
    totalMateri:            getMateriList().length,
    totalSkrining:          getSkriningList().length,
    totalPretest:           getPretestList().length,
    totalPosttest:          getPosttestList().length,
    totalAlumni:            getAlumniList().length,
    totalKader:             getKaderList().length,
    totalInformasi:         getInformasiList().length,
    totalAbsensi:           getAbsensiList().length,
    totalSertifikat:        getSertifikatList().length,
    totalDigitalApprovals:  getDigitalApprovals().length,
    totalAsset:             getAssetList().length,
    totalFolders:           getFolders().length,
    totalUsulan:            getUsulanList().length,
    totalRTL:               getRTLList().length,
    totalTimInstruktur:     getTimInstruktur().length,
    totalAngkatan:          getAngkatanPKDList().length,

    lastSync:               STATE.lastSync,
    lastSyncSource:         STATE.lastSyncSource,
    lastSyncDurationMs:     STATE.lastSyncDurationMs,
    isLoading:              STATE.isLoading,
    partialErrors:          STATE.partialErrors,
  };
}

export function getPartialStats() {
  const total = _countTotalEntities();
  return {
    hasData:        total > 0,
    totalEntities:  total,
    hasErrors:      STATE.partialErrors.length > 0,
    errors:         STATE.partialErrors,
  };
}

// ============================================================
//   READY CHECKS
// ============================================================
export function isReady() {
  return !STATE.isLoading && STATE.lastSync > 0;
}

export function hasData() {
  return _countTotalEntities() > 0;
}

export function ensureDataReady(timeoutMs = 15000) {
  return new Promise((resolve) => {
    if (isReady() || hasData()) return resolve(true);

    const start = Date.now();
    const timer = setInterval(() => {
      if (isReady() || hasData()) {
        clearInterval(timer);
        resolve(true);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, 200);
  });
}

// ============================================================
//   CLEAR STATE
// ============================================================
export function clearState() {
  STATE.peserta = [];
  STATE.sesi = [];
  STATE.materi = [];
  STATE.skrining = [];
  STATE.pretest = [];
  STATE.posttest = [];
  STATE.alumni = [];
  STATE.kader = [];
  STATE.informasi = [];
  STATE.absensi = [];
  STATE.sertifikat = [];
  STATE.digitalApprovals = [];
  STATE.asset = [];
  STATE.folders = [];
  STATE.usulan = [];
  STATE.rtl = [];
  STATE.timInstruktur = [];

  STATE.angkatanPKDList = [];
  STATE.activeAngkatan = null;

  STATE.quizSettings = {};
  STATE.loginMode = { enabled: false };
  STATE.publicVisibility = {};
  STATE.pkdLokasi = '';
  STATE.formSettings = [];
  STATE.realtime = { enabled: false };

  STATE.isLoading = false;
  STATE.lastSync = 0;
  STATE.lastError = null;
  STATE.lastSyncSource = null;
  STATE.lastSyncDurationMs = 0;
  STATE.partialErrors = [];

  currentLoadPromise = null;
  queuedForceRefresh = null;

  notifySubscribers('cleared');
  console.log('[AdminModule] 🧹 State cleared');
}

// ============================================================
//   HELPER — withTimeout
// ============================================================
function withTimeout(promise, ms, label = 'API') {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Timeout ${label} after ${ms}ms`)),
      ms
    );
  });
  return Promise.race([promise, timeoutPromise])
    .finally(() => { if (timer) clearTimeout(timer); });
}

// ============================================================
//   LOAD — BATCH (single request) — v30.0.6
// ============================================================
async function loadBatch(timeoutMs = BATCH_TIMEOUT_MS) {
  const t0 = Date.now();

  // 🔥 FIX v30.0.6: teruskan timeoutMs ke api.js
  const batchPromise = apiGetBootstrapData(timeoutMs);
  let timeoutId = null;
  const timeoutPromise = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve({ __timeout: true }), timeoutMs);
  });

  let result;
  try {
    result = await Promise.race([batchPromise, timeoutPromise]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }

  if (result && result.__timeout) {
    throw new Error(`Batch timeout after ${timeoutMs}ms`);
  }

  if (!result || !result.success) {
    throw new Error(result?.error || 'Batch failed');
  }

  // 🔥 FIX v30.0.6: validasi bentuk payload sebelum menimpa state
  const data = result.data;
  const isPlainObj = data && typeof data === 'object' && !Array.isArray(data);
  const hasExpectedKey = isPlainObj && EXPECTED_ARRAY_KEYS.some(k => Array.isArray(data[k]));
  if (!hasExpectedKey) {
    throw new Error('Format respons bootstrap tidak valid — fallback ke parallel');
  }

  const elapsed = Date.now() - t0;

  if (Array.isArray(data.peserta))          STATE.peserta          = data.peserta;
  if (Array.isArray(data.sesi))             STATE.sesi             = data.sesi;
  if (Array.isArray(data.materi))           STATE.materi           = data.materi;
  if (Array.isArray(data.skrining))         STATE.skrining         = data.skrining;
  if (Array.isArray(data.pretest))          STATE.pretest          = data.pretest;
  if (Array.isArray(data.posttest))         STATE.posttest         = data.posttest;
  if (Array.isArray(data.alumni))           STATE.alumni           = data.alumni;
  if (Array.isArray(data.kader))            STATE.kader            = data.kader;
  if (Array.isArray(data.informasi))        STATE.informasi        = data.informasi;
  if (Array.isArray(data.absensi))          STATE.absensi          = data.absensi;
  if (Array.isArray(data.sertifikat))       STATE.sertifikat       = data.sertifikat;
  if (Array.isArray(data.digitalApprovals)) STATE.digitalApprovals = data.digitalApprovals;
  if (Array.isArray(data.asset))            STATE.asset            = data.asset;
  if (Array.isArray(data.folders))          STATE.folders          = data.folders;
  if (Array.isArray(data.usulan))           STATE.usulan           = data.usulan;
  if (Array.isArray(data.rtl))              STATE.rtl              = data.rtl;
  if (Array.isArray(data.timInstruktur))    STATE.timInstruktur    = data.timInstruktur;

  if (data.quizSettings && typeof data.quizSettings === 'object') {
    STATE.quizSettings = data.quizSettings;
  }
  if (data.loginMode && typeof data.loginMode === 'object') {
    STATE.loginMode = data.loginMode;
  }
  if (data.publicVisibility && typeof data.publicVisibility === 'object') {
    STATE.publicVisibility = data.publicVisibility;
  }
  if (typeof data.pkdLokasi === 'string') {
    STATE.pkdLokasi = data.pkdLokasi;
  }
  if (Array.isArray(data.formSettings)) {
    STATE.formSettings = data.formSettings;
  }
  if (data.realtime && typeof data.realtime === 'object') {
    STATE.realtime = data.realtime;
  }

  if (Array.isArray(data.angkatanPKDList)) {
    STATE.angkatanPKDList = data.angkatanPKDList;
  }
  if (data.activeAngkatan !== undefined) {
    STATE.activeAngkatan = data.activeAngkatan;
  }

  STATE.partialErrors = [];

  console.log(`✅ [AdminModule] Loaded via batch in ${elapsed}ms:`, {
    peserta: STATE.peserta.length,
    sesi: STATE.sesi.length,
    materi: STATE.materi.length,
    skrining: STATE.skrining.length,
    pretest: STATE.pretest.length,
    posttest: STATE.posttest.length,
    alumni: STATE.alumni.length,
    kader: STATE.kader.length,
    informasi: STATE.informasi.length,
    absensi: STATE.absensi.length,
    rtl: STATE.rtl.length,
    usulan: STATE.usulan.length,
    timInstruktur: STATE.timInstruktur.length,
    digitalApprovals: STATE.digitalApprovals.length,
    sertifikat: STATE.sertifikat.length,
    angkatan: STATE.angkatanPKDList.length,
  });

  return { elapsed, source: 'batch' };
}

// ============================================================
//   HELPER — NORMALIZE SETTING RESPONSE
// ============================================================
function _checkCircuitOpen() {
  try {
    if (typeof apiGetCircuitState === 'function') {
      const circuit = apiGetCircuitState();
      if (circuit && circuit.isOpen) return circuit;
    }
  } catch (e) { /* ignore */ }
  return null;
}

function _applyTaskResult(key, res) {
  const data = res.data;
  switch (key) {
    case 'peserta':          STATE.peserta          = Array.isArray(data) ? data : []; break;
    case 'sesi':             STATE.sesi             = Array.isArray(data) ? data : []; break;
    case 'alumni':           STATE.alumni           = Array.isArray(data) ? data : []; break;
    case 'materi':           STATE.materi           = Array.isArray(data) ? data : []; break;
    case 'skrining':         STATE.skrining         = Array.isArray(data) ? data : []; break;
    case 'pretest':          STATE.pretest          = Array.isArray(data) ? data : []; break;
    case 'posttest':         STATE.posttest         = Array.isArray(data) ? data : []; break;
    case 'kader':            STATE.kader            = Array.isArray(data) ? data : []; break;
    case 'informasi':        STATE.informasi        = Array.isArray(data) ? data : []; break;
    case 'absensi':          STATE.absensi          = Array.isArray(data) ? data : []; break;
    case 'sertifikat':       STATE.sertifikat       = Array.isArray(data) ? data : []; break;
    case 'digitalApprovals': STATE.digitalApprovals = Array.isArray(data) ? data : []; break;
    case 'asset':            STATE.asset            = Array.isArray(data) ? data : []; break;
    case 'folders':          STATE.folders          = Array.isArray(data) ? data : []; break;
    case 'rtl':              STATE.rtl              = Array.isArray(data) ? data : []; break;
    case 'usulan':           STATE.usulan           = Array.isArray(data) ? data : []; break;
    case 'timInstruktur':    STATE.timInstruktur    = Array.isArray(data) ? data : []; break;
    case 'angkatanPKDList':  STATE.angkatanPKDList  = Array.isArray(data) ? data : []; break;
    case 'loginMode':
      STATE.loginMode = (data && typeof data === 'object')
        ? data
        : (res.enabled !== undefined ? { enabled: Boolean(res.enabled) } : { enabled: false });
      break;
    case 'publicVisibility':
      STATE.publicVisibility = (data && typeof data === 'object')
        ? data
        : (res.visibility && typeof res.visibility === 'object' ? res.visibility : {});
      break;
    case 'pkdLokasi':
      STATE.pkdLokasi = typeof data === 'string'
        ? data
        : (typeof res.lokasi === 'string' ? res.lokasi : '');
      break;
    case 'formSettings':
      STATE.formSettings = Array.isArray(data)
        ? data
        : (Array.isArray(res.fields) ? res.fields : []);
      break;
    case 'realtime':
      STATE.realtime = (data && typeof data === 'object')
        ? data
        : (res.enabled !== undefined ? { enabled: Boolean(res.enabled) } : { enabled: false });
      break;
    case 'quizSettings':
      STATE.quizSettings = (data && typeof data === 'object')
        ? data
        : (res.settings && typeof res.settings === 'object' ? res.settings : {});
      break;
  }
}

// ============================================================
//   LOAD — PARALLEL (sequential batch, anti CORS storm) — v30.0.6
// ============================================================
async function loadParallel() {
  console.log('[AdminModule] Loading parallel (sequential batch)...');
  const t0 = Date.now();

  const initialCircuit = _checkCircuitOpen();
  if (initialCircuit) {
    throw new Error(
      `Circuit open — server throttle (${initialCircuit.failures} failures, ` +
      `cooldown ${Math.round((initialCircuit.remainingMs || 0) / 1000)}s)`
    );
  }

  // 🔥 FIX v30.0.6: entitas inti dimasukkan di awal dengan throttling BATCH_SIZE=2
  const tasks = [
    { key: 'peserta',          fn: () => apiGetPesertaList() },
    { key: 'sesi',             fn: () => apiGetSesiAbsen() },
    { key: 'alumni',           fn: () => apiGetAlumniList() },
    { key: 'materi',           fn: () => apiGetMateriList() },
    { key: 'skrining',         fn: () => apiGetSkriningResponses() },
    { key: 'pretest',          fn: () => apiGetPretestResponses() },
    { key: 'posttest',         fn: () => apiGetPosttestResponses() },
    { key: 'kader',            fn: () => apiGetKaderList() },
    { key: 'informasi',        fn: () => apiGetInfoList() },
    { key: 'absensi',          fn: () => apiGetAbsensiResponses() },
    { key: 'sertifikat',       fn: () => apiGetUploadedCertificates() },
    { key: 'digitalApprovals', fn: () => apiGetAllDigitalApprovals() },
    { key: 'asset',            fn: () => apiGetAssetList() },
    { key: 'folders',          fn: () => apiGetFolders({ all: 'true' }) },
    { key: 'rtl',              fn: () => apiGetRTLTasks() },
    { key: 'usulan',           fn: () => apiGetUsulanList() },
    { key: 'timInstruktur',    fn: () => apiGetTimInstrukturList() },
    { key: 'angkatanPKDList',  fn: () => apiGetAngkatanPKDWithCount() },
    { key: 'loginMode',        fn: () => apiGetLoginMode() },
    { key: 'publicVisibility', fn: () => apiGetPublicVisibility() },
    { key: 'pkdLokasi',        fn: () => apiGetPKDLokasi() },
    { key: 'formSettings',     fn: () => apiGetFormSettings() },
    { key: 'realtime',         fn: () => apiGetRealtimeSetting() },
    { key: 'quizSettings',     fn: () => apiGetQuizSettings() },
  ];

  const partialErrors = [];
  let succeeded = 0;

  for (let i = 0; i < tasks.length; i += BATCH_SIZE) {
    const openCircuit = _checkCircuitOpen();
    if (openCircuit) {
      const msg = `Circuit open — server throttle (cooldown ${Math.round((openCircuit.remainingMs || 0) / 1000)}s)`;
      for (let j = i; j < tasks.length; j++) {
        partialErrors.push({ key: tasks[j].key, error: msg });
      }
      console.warn(`[AdminModule] ⚠️ ${msg} — berhenti di batch ${Math.floor(i / BATCH_SIZE) + 1}`);
      break;
    }

    const batch = tasks.slice(i, i + BATCH_SIZE);

    console.log(
      `[AdminModule] Batch ${Math.floor(i / BATCH_SIZE) + 1}/${Math.ceil(tasks.length / BATCH_SIZE)} ` +
      `(${batch.map(t => t.key).join(', ')})`
    );

    const results = await Promise.allSettled(
      batch.map(async (t) => {
        try {
          const res = await withTimeout(t.fn(), PARALLEL_TASK_TIMEOUT_MS, t.key);
          return { key: t.key, res };
        } catch (e) {
          return { key: t.key, error: e.message || 'unknown' };
        }
      })
    );

    for (const r of results) {
      if (r.status !== 'fulfilled') {
        partialErrors.push({ key: 'unknown', error: r.reason?.message || 'unknown' });
        continue;
      }
      const { key, res, error } = r.value;
      if (error) {
        partialErrors.push({ key, error });
        console.warn(`[AdminModule] ⚠️ ${key}: ${error}`);
        continue;
      }
      if (!res || !res.success) {
        const errMsg = res?.error || 'unknown';
        partialErrors.push({ key, error: errMsg });
        console.warn(`[AdminModule] ⚠️ ${key}: ${errMsg}`);
        continue;
      }

      _applyTaskResult(key, res);
      succeeded++;
    }

    if (i + BATCH_SIZE < tasks.length) {
      await new Promise(r => setTimeout(r, BATCH_DELAY_MS));
    }
  }

  STATE.partialErrors = partialErrors;
  const elapsed = Date.now() - t0;

  if (succeeded === 0 && partialErrors.length > 0) {
    throw new Error(partialErrors[0].error || 'Semua request paralel gagal');
  }

  console.log(
    `✅ [AdminModule] Parallel done in ${elapsed}ms — ` +
    `${succeeded}/${tasks.length} ok, ${partialErrors.length} error(s)`,
    {
      peserta: STATE.peserta.length,
      sesi: STATE.sesi.length,
      skrining: STATE.skrining.length,
      pretest: STATE.pretest.length,
      posttest: STATE.posttest.length,
      alumni: STATE.alumni.length,
    }
  );

  return { elapsed, source: 'parallel', errors: partialErrors.length, succeeded };
}

// ============================================================
//   LOAD ALL DATA — v30.0.6 (promise-based, anti race)
// ============================================================
async function _performLoad() {
  STATE.isLoading = true;
  STATE.lastError = null;

  const t0 = Date.now();

  try {
    // ---- Attempt 1: batch ----
    try {
      const result = await loadBatch();
      STATE.lastSync = Date.now();
      STATE.lastSyncSource = 'batch';
      STATE.lastSyncDurationMs = result.elapsed;
      STATE.partialErrors = [];
      notifySubscribers('all');
      return { success: true, source: 'batch', elapsed: result.elapsed };
    } catch (batchErr) {
      console.warn('[AdminModule] Batch failed, fallback paralel:', batchErr.message);
      await new Promise(r => setTimeout(r, FALLBACK_DELAY_MS));
    }

    // ---- Attempt 2: parallel ----
    try {
      const result = await loadParallel();
      STATE.lastSync = Date.now();
      STATE.lastSyncSource = 'parallel';
      STATE.lastSyncDurationMs = result.elapsed;
      notifySubscribers('all');
      return {
        success: true,
        source: 'parallel',
        elapsed: result.elapsed,
        partialErrors: result.errors,
      };
    } catch (parErr) {
      console.error('[AdminModule] Parallel failed:', parErr.message);

      // 🔥 FIX v30.0.6: jangan perbarui STATE.lastSync saat fallback ke cache lama
      if (hasData()) {
        STATE.lastError = parErr.message;
        notifySubscribers('partial');
        return {
          success: true,
          source: 'cache',
          partial: true,
          error: parErr.message,
        };
      }

      throw parErr;
    }
  } catch (err) {
    STATE.lastError = err.message;
    console.error('❌ [AdminModule] loadAllData error:', err);
    return { success: false, error: err.message };
  } finally {
    STATE.isLoading = false;
    STATE.lastSyncDurationMs = Date.now() - t0;
  }
}

export async function loadAllData(force = false) {
  const now = Date.now();

  if (!force && isReady() && (now - STATE.lastSync) < TTL_FRESH_MS) {
    console.log('[AdminModule] ⏭️ Skipped — data fresh');
    return { success: true, skipped: true, source: 'cache' };
  }

  if (currentLoadPromise) {
    if (force) {
      console.log('[AdminModule] ⏳ Force refresh queued after current load...');
      if (!queuedForceRefresh) {
        queuedForceRefresh = currentLoadPromise
          .catch(() => {})
          .then(() => {
            queuedForceRefresh = null;
            return loadAllData(true);
          });
      }
      return queuedForceRefresh;
    }

    console.log('[AdminModule] ⏳ Load in progress — waiting...');
    try {
      await currentLoadPromise;
    } catch (e) { /* ignore */ }
    return { success: true, skipped: true, source: 'wait' };
  }

  currentLoadPromise = _performLoad();
  try {
    return await currentLoadPromise;
  } finally {
    currentLoadPromise = null;
  }
}

// ============================================================
//   Refresh Angkatan PKD (manual)
// ============================================================
export async function refreshAngkatanPKD() {
  try {
    const res = await withTimeout(
      apiGetAngkatanPKDWithCount(),
      PARALLEL_TASK_TIMEOUT_MS,
      'AngkatanPKDWithCount'
    );
    if (res && res.success) {
      STATE.angkatanPKDList = Array.isArray(res.data) ? res.data : [];
      notifySubscribers('angkatan');
      return { success: true, count: STATE.angkatanPKDList.length };
    } else {
      console.warn('[AdminModule] refreshAngkatanPKD failed:', res?.error);
      return { success: false, error: res?.error || 'Unknown error' };
    }
  } catch (e) {
    console.warn('[AdminModule] refreshAngkatanPKD:', e.message);
    return { success: false, error: e.message };
  }
}

// ============================================================
//   CRUD WRAPPERS — auto-refresh setelah mutasi
// ============================================================
async function _refresh() {
  if (MUTATION_REFRESH) {
    try { await loadAllData(true); }
    catch (e) { console.warn('[AdminModule] Auto-refresh failed:', e); }
  }
}

// ---- PESERTA ----
export async function deletePeserta(id) {
  const { deletePeserta: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

export async function updatePeserta(data) {
  const { updatePeserta: api } = await import('../core/api.js');
  const res = await api(data);
  if (res?.success) await _refresh();
  return res;
}

export async function addPeserta(data) {
  const { submitPeserta: api } = await import('../core/api.js');
  const res = await api(data);
  if (res?.success) await _refresh();
  return res;
}

export async function approvePeserta(id) {
  const { approvePeserta: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

export async function rejectPeserta(id) {
  const { rejectPeserta: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

export async function approveMultiplePeserta(ids, onProgress) {
  const { approvePeserta: api } = await import('../core/api.js');
  let successCount = 0;
  let failCount = 0;
  const total = Array.isArray(ids) ? ids.length : 0;

  for (let i = 0; i < total; i++) {
    try {
      const res = await api(ids[i]);
      if (res?.success) successCount++;
      else failCount++;
    } catch (e) {
      failCount++;
    }

    if (typeof onProgress === 'function') {
      try { onProgress(i + 1, total, 'processing'); }
      catch (e) { /* silent */ }
    }

    if (i < total - 1) {
      await new Promise(r => setTimeout(r, 400));
    }
  }

  if (successCount > 0) await _refresh();

  return { successCount, failCount, total };
}

export async function moveMultipleToAlumni(ids) {
  const { moveMultipleToAlumni: api } = await import('../core/api.js');
  const res = await api(ids);
  if (res?.success) await _refresh();
  return res;
}

export async function moveToAlumni(id) {
  const { moveToAlumni: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

// ---- SESI ABSEN ----
export async function addSesiAbsen(nama, waktuMulai, waktuSelesai, aktif, password) {
  const { addSesiAbsen: api } = await import('../core/api.js');
  const res = await api(nama, waktuMulai, waktuSelesai, aktif, password);
  if (res?.success) await _refresh();
  return res;
}

export async function updateSesiAbsen(id, nama, waktuMulai, waktuSelesai, aktif, password) {
  const { updateSesiAbsen: api } = await import('../core/api.js');
  const res = await api(id, nama, waktuMulai, waktuSelesai, aktif, password);
  if (res?.success) await _refresh();
  return res;
}

export async function deleteSesiAbsen(id) {
  const { deleteSesiAbsen: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

export async function toggleAttendanceSession(id, open) {
  const { toggleAttendanceSession: api } = await import('../core/api.js');
  const res = await api(id, open);
  if (res?.success) await _refresh();
  return res;
}

export async function regenerateQRSesi(id) {
  const { regenerateQRSesi: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

// ---- MATERI ----
export async function deleteMateri(id, fileId) {
  const { deleteMateri: api } = await import('../core/api.js');
  const res = await api(id, fileId);
  if (res?.success) await _refresh();
  return res;
}

export async function addMateri(params) {
  const { addMateri: api } = await import('../core/api.js');
  const res = await api(
    params.judul, params.deskripsi, params.file,
    params.fileName, params.uploadBy
  );
  if (res?.success) await _refresh();
  return res;
}

export async function updateMateri(params) {
  const { updateMateri: api } = await import('../core/api.js');
  const res = await api(params);
  if (res?.success) await _refresh();
  return res;
}

// ---- SKRINING ----
export async function addSkriningQuestion(params) {
  const { addSkriningQuestion: api } = await import('../core/api.js');
  const res = await api(params);
  if (res?.success) await _refresh();
  return res;
}

export async function updateSkriningQuestion(params) {
  const { updateSkriningQuestion: api } = await import('../core/api.js');
  const res = await api(params);
  if (res?.success) await _refresh();
  return res;
}

export async function deleteSkriningQuestion(id) {
  const { deleteSkriningQuestion: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

// ---- RTL ----
export async function deleteRTLTask(id) {
  const { deleteRTLTask: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

export async function approveRTLTask(id) {
  const { approveRTLTask: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

export async function addRTLTask(params) {
  const { addRTLTask: api } = await import('../core/api.js');
  const res = await api(params);
  if (res?.success) await _refresh();
  return res;
}

export async function updateRTLTask(params) {
  const { updateRTLTask: api } = await import('../core/api.js');
  const res = await api(params);
  if (res?.success) await _refresh();
  return res;
}

// ---- TIM INSTRUKTUR ----
export async function addTimInstruktur(params) {
  const { addTimInstruktur: api } = await import('../core/api.js');
  const res = await api(params);
  if (res?.success) await _refresh();
  return res;
}

export async function updateTimInstruktur(params) {
  const { updateTimInstruktur: api } = await import('../core/api.js');
  const res = await api(params);
  if (res?.success) await _refresh();
  return res;
}

export async function deleteTimInstruktur(id) {
  const { deleteTimInstruktur: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

export async function reorderTimInstruktur(orders) {
  const { reorderTimInstruktur: api } = await import('../core/api.js');
  const res = await api(orders);
  return res;
}

// ---- INFORMASI ----
export async function addInfo(params) {
  const { addInfo: api } = await import('../core/api.js');
  const res = await api(params);
  if (res?.success) await _refresh();
  return res;
}

export async function updateInfo(params) {
  const { updateInfo: api } = await import('../core/api.js');
  const res = await api(params);
  if (res?.success) await _refresh();
  return res;
}

export async function deleteInfo(id) {
  const { deleteInfo: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

export async function toggleInfoStatus(id) {
  const { toggleInfoStatus: api } = await import('../core/api.js');
  const res = await api(id);
  if (res?.success) await _refresh();
  return res;
}

// ---- SETTINGS ----
export async function setFormSettings(fields) {
  const { setFormSettings: api } = await import('../core/api.js');
  const res = await api(fields);
  if (res?.success) await _refresh();
  return res;
}

export async function setLoginMode(enabled) {
  const { setLoginMode: api } = await import('../core/api.js');
  const res = await api(enabled);
  if (res?.success) await _refresh();
  return res;
}

export async function setPublicVisibility(data) {
  const { setPublicVisibility: api } = await import('../core/api.js');
  const res = await api(data);
  if (res?.success) await _refresh();
  return res;
}

// ============================================================
//   ANGKATAN PKD — CRUD WRAPPER (no double refresh)
// ============================================================
export async function addAngkatanPKD(nama, tahun, status, lokasi, tglMulai, tglSelesai) {
  try {
    const res = await apiAddAngkatanPKD(nama, tahun, status, lokasi, tglMulai, tglSelesai);
    if (res?.success) {
      if (MUTATION_REFRESH) await _refresh();
      else await refreshAngkatanPKD();
    }
    return res;
  } catch (e) {
    console.warn('[AdminModule] addAngkatanPKD error:', e.message);
    return { success: false, error: e.message };
  }
}

export async function updateAngkatanPKD(data) {
  try {
    const res = await apiUpdateAngkatanPKD(data);
    if (res?.success) {
      if (MUTATION_REFRESH) await _refresh();
      else await refreshAngkatanPKD();
    }
    return res;
  } catch (e) {
    console.warn('[AdminModule] updateAngkatanPKD error:', e.message);
    return { success: false, error: e.message };
  }
}

export async function deleteAngkatanPKD(id) {
  try {
    const res = await apiDeleteAngkatanPKD(id);
    if (res?.success) {
      if (MUTATION_REFRESH) await _refresh();
      else await refreshAngkatanPKD();
    }
    return res;
  } catch (e) {
    console.warn('[AdminModule] deleteAngkatanPKD error:', e.message);
    return { success: false, error: e.message };
  }
}

export async function getAngkatanDetail(namaOrId) {
  try {
    return await apiGetAngkatanDetail(namaOrId);
  } catch (e) {
    console.warn('[AdminModule] getAngkatanDetail error:', e.message);
    return { success: false, error: e.message };
  }
}

// ============================================================
//   EXPORT — AdminModule object (namespace)
// ============================================================
export const AdminModule = {
  // Subscribe
  subscribe,

  // Getters
  getState,
  getStats,
  getPartialStats,

  getPesertaList,
  getSesiList,
  getMateriList,
  getSkriningList,
  getPretestList,
  getPosttestList,
  getAlumniList,
  getKaderList,
  getInformasiList,
  getInfoList,
  getAbsensiList,
  getSertifikatList,
  getDigitalApprovals,
  getAssetList,
  getFolders,
  getUsulanList,
  getRTLList,
  getTimInstruktur,
  getTimInstrukturList,
  getQuizSettings,
  getLoginMode,
  getPublicVisibility,
  getPKDLokasi,
  getFormSettings,
  getRealtimeSetting,
  getPesertaById,

  // Angkatan PKD
  getAngkatanPKDList,
  getActiveAngkatan,
  getAngkatanByName,
  getAngkatanById,

  // Ready checks
  isReady,
  hasData,
  ensureDataReady,

  // Main
  loadAllData,
  clearState,
  refreshAngkatanPKD,

  // CRUD Peserta
  deletePeserta,
  updatePeserta,
  addPeserta,
  approvePeserta,
  rejectPeserta,
  approveMultiplePeserta,
  moveMultipleToAlumni,
  moveToAlumni,

  // CRUD Sesi Absen
  addSesiAbsen,
  updateSesiAbsen,
  deleteSesiAbsen,
  toggleAttendanceSession,
  regenerateQRSesi,

  // CRUD Materi
  addMateri,
  updateMateri,
  deleteMateri,

  // CRUD Skrining
  addSkriningQuestion,
  updateSkriningQuestion,
  deleteSkriningQuestion,

  // CRUD RTL
  addRTLTask,
  updateRTLTask,
  deleteRTLTask,
  approveRTLTask,

  // CRUD Tim Instruktur
  addTimInstruktur,
  updateTimInstruktur,
  deleteTimInstruktur,
  reorderTimInstruktur,

  // CRUD Informasi
  addInfo,
  updateInfo,
  deleteInfo,
  toggleInfoStatus,

  // CRUD Angkatan
  addAngkatanPKD,
  updateAngkatanPKD,
  deleteAngkatanPKD,
  getAngkatanDetail,

  // Settings
  setFormSettings,
  setLoginMode,
  setPublicVisibility,
};

export default { AdminModule };

// ============================================================
//   CONSOLE BANNER
// ============================================================
console.log(
  '%c AdminModule v30.0.6 — Full Fix (Payload Validation + Safe Parallel + No Double Refresh) ',
  'background:#8b5cf6;color:#fff;padding:2px 6px;border-radius:4px;font-weight:600;'
);