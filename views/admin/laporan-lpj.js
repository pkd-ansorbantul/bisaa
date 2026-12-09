// ============================================================
// VIEW: laporan-lpj.js — v2.8.0 (FULL FIX — ALL SECTIONS + TOC)
// ============================================================
// CHANGELOG v2.8.0:
//   ✅ FIX: Foto Instruktur & Peserta & Dokumentasi (Google Drive thumbnail)
//   ✅ FIX: normalizeFotoUrl() → drive.google.com/thumbnail?id=...&sz=w400
//   ✅ FIX: getFotoUrl() diperluas + nested fallback (user/profile/peserta)
//   ✅ FIX: Semua <img> foto diberi referrerpolicy="no-referrer" crossorigin
//   ✅ NEW: buildTocPage() — Daftar Isi dinamis sesuai bab terpilih
//   ✅ FIX: buildA4DocumentMarkup() — pageMap presisi + totalPages akurat
//   ✅ FIX: sectionHeader() — dukung nomor kosong (untuk TOC)
//   ✅ FIX: Debug log sample instruktur (opsional)
// ============================================================

import * as Api from '../../js/core/api.js';
import * as VH from '../../js/core/view-helpers.js';
import { BASE_PATH } from '../../js/core/config.js';
import { AdminModule } from '../../js/modules/admin.js';

// ============================================================
//   SAFE FALLBACK BINDINGS (ANTI-CRASH)
// ============================================================
const callApi = typeof Api.callApi === 'function' ? Api.callApi : (() => Promise.resolve({ success: false, data: [] }));
const showToast = typeof Api.showToast === 'function' ? Api.showToast : console.log;
const escapeHtml = typeof Api.escapeHtml === 'function' ? Api.escapeHtml : (s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
const formatDateTimeID = typeof Api.formatDateTimeID === 'function' ? Api.formatDateTimeID : (s => new Date(s).toLocaleString('id-ID'));
const getSkriningQuestions = typeof Api.getSkriningQuestions === 'function' ? Api.getSkriningQuestions : (() => Promise.resolve([]));

const getEl = typeof VH.getEl === 'function' ? VH.getEl : (id => document.getElementById(id));
const debounce = typeof VH.debounce === 'function' ? VH.debounce : ((fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; });
const setBtnLoading = typeof VH.setBtnLoading === 'function' ? VH.setBtnLoading : ((el, l) => { if (el) el.disabled = !!l; });
const cleanupBootstrapArtifacts = typeof VH.cleanupBootstrapArtifacts === 'function' ? VH.cleanupBootstrapArtifacts : (() => {});
const createViewContext = typeof VH.createViewContext === 'function' ? VH.createViewContext : ((init) => { const state = Object.assign({}, init); return { state, mounted: false, subscribeToData: async () => {}, cleanup: () => {} }; });

// ============================================================
//   THEME PALETTES & CONFIG
// ============================================================
const COVER_THEMES = {
  'emerald-exec':      { primary: '#064e3b', secondary: '#047857', accent: '#d97706', accentSoft: '#fef3c7', bgTint: '#ecfdf5', textMain: '#0f172a', textMuted: '#475569' },
  'navy-slate':        { primary: '#0f172a', secondary: '#1e3a8a', accent: '#0284c7', accentSoft: '#e0f2fe', bgTint: '#f0f9ff', textMain: '#0f172a', textMuted: '#475569' },
  'editorial-minimal': { primary: '#18181b', secondary: '#3f3f46', accent: '#dc2626', accentSoft: '#fee2e2', bgTint: '#fafafa', textMain: '#18181b', textMuted: '#52525b' }
};

const DEFAULT_CONFIG = {
  coverTheme: 'emerald-exec',
  judul: 'LAPORAN PERTANGGUNGJAWABAN (LPJ)',
  subJudul: 'Pelatihan Kepemimpinan Dasar (PKD) GP Ansor Kabupaten Bantul',
  penyelenggara: 'Pimpinan Cabang Gerakan Pemuda Ansor Kabupaten Bantul'
};

const DEFAULT_PROFIL_ORGANISASI = {
  judul: 'Tentang GP Ansor Kabupaten Bantul',
  isi: 'Gerakan Pemuda Ansor Kabupaten Bantul adalah organisasi kepemudaan yang berkhidmat di bawah Nahdlatul Ulama. Kami berkomitmen mencetak kader-kader pemimpin yang berakhlakul karimah, nasionalis, dan berwawasan kebangsaan.',
  visi: 'Terwujudnya kader Ansor yang tangguh, profesional, dan berakhlakul karimah.',
  misi: 'Menyelenggarakan pendidikan dan pelatihan kader yang berkualitas, berkelanjutan, dan berbasis nilai Ahlussunnah wal Jamaah.'
};

// ============================================================
//   UTIL & HELPERS
// ============================================================
function getPesertaLokasi(p) { return String((p && (p.lokasi_pkd || p.angkatan || p.utusan)) || '').trim(); }
function normalizeArray(r) { if (Array.isArray(r)) return r; if (r && r.success && Array.isArray(r.data)) return r.data; if (r && Array.isArray(r.data)) return r.data; return []; }
function safeCallMethod(obj, methodName, fallback = []) {
  try {
    if (obj && typeof obj[methodName] === 'function') {
      const v = obj[methodName]();
      return Array.isArray(v) ? v : fallback;
    }
  } catch (e) { /* silent */ }
  return fallback;
}

function getQRCodeFn() {
  try {
    if (typeof window.qrcode === 'function') return window.qrcode;
    if (typeof qrcode === 'function') return qrcode;
  } catch (e) { /* silent */ }
  return null;
}

function buildQrDataUrl(text, cellSize = 4, margin = 8) {
  const qrFn = getQRCodeFn(); if (!qrFn || !text) return '';
  try {
    const qr = qrFn(0, 'M'); qr.addData(text); qr.make();
    const n = qr.getModuleCount(); const size = n * cellSize + margin * 2;
    const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
    const c2d = canvas.getContext('2d');
    c2d.fillStyle = '#fff'; c2d.fillRect(0, 0, size, size);
    c2d.fillStyle = '#0f172a';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) c2d.fillRect(margin + c * cellSize, margin + r * cellSize, cellSize, cellSize);
    return canvas.toDataURL('image/png');
  } catch (e) { return ''; }
}

function generateQrCanvasElement(text, opts = {}) {
  const qrFn = getQRCodeFn();
  if (!qrFn) { const s = document.createElement('span'); s.textContent = 'Library QR belum siap'; return s; }
  const cs = opts.cellSize || 6, mg = opts.margin || 14;
  const qr = qrFn(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), size = n * cs + mg * 2;
  const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
  const c2d = canvas.getContext('2d');
  c2d.fillStyle = '#fff'; c2d.fillRect(0, 0, size, size);
  c2d.fillStyle = '#0f172a';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) c2d.fillRect(mg + c * cs, mg + r * cs, cs, cs);
  canvas.style.cssText = 'border:2px solid #e2e8f0;border-radius:16px;padding:10px;background:#fff;max-width:240px;width:100%;';
  return canvas;
}

function computeAvgScore(list) {
  if (!list || !list.length) return '0';
  let s = 0, c = 0;
  list.forEach(it => {
    const v = parseFloat(it.skor ?? it.score ?? it.nilai ?? it.persentase);
    if (!isNaN(v)) { s += v; c++; }
  });
  return c > 0 ? (s / c).toFixed(1) : '0';
}

// ============================================================
//   FOTO & PROFIL HELPERS  — FIX GOOGLE DRIVE THUMBNAIL
// ============================================================
function normalizeFotoUrl(url) {
  if (!url) return '';
  const s = String(url).trim();
  if (!s || s === '-' || s === 'null' || s === 'undefined' || s === 'false') return '';

  // Google Drive: /file/d/ID/...  → thumbnail endpoint (bisa di-hotlink di <img>)
  const driveFile = s.match(/drive\.google\.com\/file\/d\/([^/?#]+)/);
  if (driveFile) return `https://drive.google.com/thumbnail?id=${driveFile[1]}&sz=w400`;

  // Google Drive: /open?id=ID
  const driveOpen = s.match(/drive\.google\.com\/open\?id=([^&]+)/);
  if (driveOpen) return `https://drive.google.com/thumbnail?id=${driveOpen[1]}&sz=w400`;

  // Google Drive: /uc?id=ID atau /uc?export=view&id=ID
  const driveUc = s.match(/drive\.google\.com\/uc\?[^#]*?id=([^&]+)/);
  if (driveUc) return `https://drive.google.com/thumbnail?id=${driveUc[1]}&sz=w400`;

  // Google Drive: lh3.googleusercontent.com/d/ID
  const driveLh3 = s.match(/lh3\.googleusercontent\.com\/d\/([^/?#=]+)/);
  if (driveLh3) return `https://lh3.googleusercontent.com/d/${driveLh3[1]}=w400`;

  return s;
}

function getFotoUrl(item) {
  if (!item || typeof item !== 'object') return '';

  // Daftar properti foto yang mungkin (diperluas)
  const directProps = [
    'foto', 'foto_url', 'fotoUrl', 'foto_profil', 'fotoProfil',
    'foto_peserta', 'fotoPeserta', 'foto_instruktur', 'fotoInstruktur',
    'foto_kader', 'fotoKader',
    'pas_foto', 'pasFoto', 'avatar', 'avatar_url', 'avatarUrl',
    'thumbnail', 'thumb', 'image_url', 'imageUrl', 'img', 'image', 'picture',
    'gambar', 'url', 'file_url', 'fileUrl', 'profile_photo', 'profilePhoto',
    'photo', 'photo_url', 'photoUrl'
  ];

  for (const key of directProps) {
    if (item[key]) {
      const v = normalizeFotoUrl(item[key]);
      if (v) return v;
    }
  }

  // Nested fallback (jika objek dibungkus)
  if (item.user && typeof item.user === 'object') { const v = getFotoUrl(item.user); if (v) return v; }
  if (item.profile && typeof item.profile === 'object') { const v = getFotoUrl(item.profile); if (v) return v; }
  if (item.peserta && typeof item.peserta === 'object') { const v = getFotoUrl(item.peserta); if (v) return v; }
  if (item.instruktur && typeof item.instruktur === 'object') { const v = getFotoUrl(item.instruktur); if (v) return v; }

  return '';
}

function getNamaLengkap(item) {
  if (!item) return '-';
  return String(
    item.nama_lengkap || item.nama || item.name || item.full_name ||
    item.peserta_nama || item.nama_peserta || item.username || '-'
  ).trim();
}

function isDokumentasi(item) {
  const kat = String(
    item.kategori || item.category || item.tipe || item.type ||
    item.jenis || item.folder || item.tag || ''
  ).toLowerCase();
  return kat.includes('dokumentasi') || kat.includes('foto') ||
         kat.includes('galeri') || kat.includes('kegiatan') ||
         kat.includes('fotografi') || kat.includes('dok');
}

function getInitials(nama) {
  return String(nama || '?').split(/\s+/).filter(Boolean).slice(0, 2)
    .map(w => w[0]).join('').toUpperCase() || '?';
}

function getDeskripsiInstruktur(item) {
  if (!item) return '';
  return String(
    item.deskripsi || item.bio || item.about || item.tentang ||
    item.keterangan || item.profil || item.deskripsi_singkat || ''
  ).trim();
}

function getKontakInstruktur(item) {
  if (!item) return '';
  return String(
    item.kontak || item.kontak_wa || item.wa || item.whatsapp || item.no_hp ||
    item.telepon || item.hp || item.phone || item.kontak_email || item.email || ''
  ).trim();
}

function getPeranInstruktur(item) {
  if (!item) return 'Instruktur';
  return String(
    item.jabatan || item.peran || item.posisi || item.role ||
    item.divisi || item.departemen || 'Instruktur'
  ).trim();
}

function buildProfileCard(nama, sub, fotoUrl, t, extra = '') {
  const initials = getInitials(nama);
  const safeNama = escapeHtml(nama);
  const safeSub = escapeHtml(sub);
  const foto = fotoUrl
    ? `<img src="${escapeHtml(fotoUrl)}" alt="${safeNama}" referrerpolicy="no-referrer" crossorigin="anonymous"
         style="width:64px;height:64px;border-radius:50%;object-fit:cover;border:3px solid ${t.accentSoft};margin:0 auto 8px;display:block;background:${t.bgTint};"
         onerror="this.style.display='none';this.nextElementSibling.style.display='flex';">
       <div style="width:64px;height:64px;border-radius:50%;background:${t.bgTint};border:3px solid ${t.accentSoft};margin:0 auto 8px;display:none;align-items:center;justify-content:center;font-size:20px;font-weight:800;color:${t.primary};">${initials}</div>`
    : `<div style="width:64px;height:64px;border-radius:50%;background:${t.bgTint};border:3px solid ${t.accentSoft};margin:0 auto 8px;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:800;color:${t.primary};">${initials}</div>`;
  return `<div style="text-align:center;padding:12px 6px;background:#fff;border:1px solid #e2e8f0;border-radius:10px;">
    ${foto}
    <div style="font-size:10px;font-weight:800;color:${t.primary};line-height:1.25;margin-bottom:2px;">${safeNama}</div>
    <div style="font-size:9px;color:${t.textMuted};line-height:1.3;">${safeSub}</div>
    ${extra}
  </div>`;
}

// ============================================================
//   SKRINING HELPERS (SMART MATCHING)
// ============================================================
function parseDataJson(item) {
  if (!item) return {};
  const raw = item.dataJson ?? item.data_json ?? item.jawaban_json ?? item.jawaban ?? null;
  if (!raw) return {};
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch (e) { /* silent */ }
  return {};
}

function getSkriningQuestionList(d) {
  const fromApi = (d && d.skriningQuestions) || [];
  if (fromApi.length > 0) {
    return fromApi.slice().sort((a, b) => (parseInt(a.urutan) || 999) - (parseInt(b.urutan) || 999));
  }
  const keySet = new Set();
  ((d && d.skrining) || []).forEach(item => {
    Object.keys(parseDataJson(item)).forEach(k => {
      const trimmed = String(k).trim();
      if (trimmed) keySet.add(trimmed);
    });
  });
  return Array.from(keySet).map((teks, idx) => ({ teks, jenis: 'text', urutan: idx + 1, _fallback: true }));
}

// ============================================================
//   CONTEXT & STATE
// ============================================================
const ctx = createViewContext(
  {
    dataset: {
      peserta: [], angkatan: [], kader: [], skrining: [], skriningQuestions: [],
      sesi: [], absensi: [], pretest: [], posttest: [],
      materi: [], informasi: [], asset: [], dokumentasi: [],
      rtl: [], ttd: [], sertifikat: [], timInstruktur: [],
      profilOrganisasi: null
    },
    galleryCache: {},
    signatures: { ketua: null, sekretaris: null, instruktur: null },
    pads: { ketua: null, sekretaris: null, instruktur: null }
  },
  {
    watchTypes: ['all', 'multiple', 'manual-refresh', 'peserta', 'angkatan', 'kader', 'sesi', 'absensi', 'skrining', 'pretest', 'posttest', 'materi', 'informasi', 'asset', 'dokumentasi', 'ttd', 'rtl', 'sertifikat', 'timInstruktur'],
    onDataChange: () => { if (ctx.mounted) collectAllAdminData(false); }
  }
);

function setCacheStatus(status) {
  const el = getEl('lpjCacheStatus'); if (!el) return;
  el.textContent = status;
  el.className = 'cache-status' + (status === 'Live' ? ' live' : (status === 'Error' || status === 'Offline') ? ' offline' : '');
}

// ============================================================
//   MOUNT / UNMOUNT
// ============================================================
export async function mount() {
  if (ctx.mounted) return unmount;
  ctx.mounted = true;
  initDefaultDateFields();
  bindEvents();
  installRouteReusedListener();
  try { await ctx.subscribeToData(); } catch (e) { /* silent */ }
  await collectAllAdminData(false);
  return unmount;
}

export function unmount() {
  if (!ctx.mounted) return;
  ctx.mounted = false;
  try { if (typeof ctx.cleanup === 'function') ctx.cleanup(); } catch (e) { /* silent */ }
  cleanupBootstrapArtifacts();
}

function initDefaultDateFields() {
  const now = new Date();
  const bulan = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const pe = getEl('lpjPeriode'); const ne = getEl('lpjNomorDokumen');
  if (pe && !pe.value) pe.value = `${bulan[now.getMonth()]} ${now.getFullYear()}`;
  if (ne && !ne.value) ne.value = `001/LPJ-PKD/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
}

// ============================================================
//   GALLERY FETCH
// ============================================================
const GALLERY_CACHE_TTL = 5 * 60 * 1000;

async function fetchAngkatanGallery(angkatanId, force = false) {
  if (!angkatanId) return [];
  const cached = ctx.state.galleryCache[angkatanId];
  if (!force && cached && (Date.now() - cached.fetchedAt < GALLERY_CACHE_TTL)) return cached.data || [];
  try {
    const res = await callApi('getAngkatanImages', { angkatan_id: angkatanId });
    const data = (res && res.success && Array.isArray(res.data)) ? res.data : [];
    ctx.state.galleryCache[angkatanId] = { data, fetchedAt: Date.now() };
    return data;
  } catch (e) { return cached?.data || []; }
}

// ============================================================
//   PROFIL ORGANISASI LOADER
// ============================================================
async function loadProfilOrganisasi() {
  try {
    const info = safeCallMethod(AdminModule, 'getInformasiList');
    if (info && info.length) {
      const profil = info.find(i => String(i.kategori || i.jenis || '').toLowerCase().includes('profil') || String(i.judul || i.nama || '').toLowerCase().includes('tentang'));
      if (profil) {
        return { judul: profil.judul || profil.nama || 'Tentang Kami', isi: profil.isi || profil.konten || profil.deskripsi || profil.keterangan || '', visi: profil.visi || '', misi: profil.misi || '' };
      }
    }
  } catch (e) { /* silent */ }
  return { ...DEFAULT_PROFIL_ORGANISASI };
}

// ============================================================
//   DATA AGGREGATOR
// ============================================================
async function collectAllAdminData(forceRefresh = false) {
  setCacheStatus('Memuat…');
  try {
    try {
      const st = typeof AdminModule.getState === 'function' ? AdminModule.getState() : {};
      if (!st.lastSync || forceRefresh) {
        if (typeof AdminModule.loadAllData === 'function') await AdminModule.loadAllData(forceRefresh);
      }
    } catch (e) { /* silent */ }

    const ds = ctx.state.dataset;
    ds.peserta = safeCallMethod(AdminModule, 'getPesertaList');
    ds.angkatan = safeCallMethod(AdminModule, 'getAngkatanList');
    ds.kader = safeCallMethod(AdminModule, 'getKaderList');
    ds.skrining = safeCallMethod(AdminModule, 'getSkriningList');
    ds.sesi = safeCallMethod(AdminModule, 'getSesiList');
    ds.absensi = safeCallMethod(AdminModule, 'getAbsensiList');
    ds.pretest = safeCallMethod(AdminModule, 'getPretestResponses');
    ds.posttest = safeCallMethod(AdminModule, 'getPosttestResponses');
    ds.materi = safeCallMethod(AdminModule, 'getMateriList');
    ds.informasi = safeCallMethod(AdminModule, 'getInformasiList');
    ds.asset = safeCallMethod(AdminModule, 'getAssetList');
    ds.rtl = safeCallMethod(AdminModule, 'getRtlList');
    ds.ttd = safeCallMethod(AdminModule, 'getDigitalApprovals');
    ds.sertifikat = safeCallMethod(AdminModule, 'getSertifikatList');

    ds.timInstruktur = safeCallMethod(AdminModule, 'getTimInstrukturList') || safeCallMethod(AdminModule, 'getTimInstruktur') || [];
    ds.dokumentasi = safeCallMethod(AdminModule, 'getDokumentasiList') || safeCallMethod(AdminModule, 'getGaleriList') || safeCallMethod(AdminModule, 'getAlbumList') || [];

    const tasks = [];
    const addTask = (condition, fn) => { if (condition) tasks.push(fn().catch(() => {})); };
    addTask(!ds.angkatan.length, () => callApi('getAngkatanPKD', {}, 'GET').then(r => ds.angkatan = normalizeArray(r)));
    addTask(!ds.kader.length, () => callApi('getAllKader', {}, 'GET').then(r => ds.kader = normalizeArray(r)));
    addTask(!ds.absensi.length, () => callApi('getAllAttendance', {}, 'GET').then(r => ds.absensi = normalizeArray(r)));
    addTask(!ds.rtl.length, () => callApi('getRTLList', {}, 'GET').then(r => ds.rtl = normalizeArray(r)));
    addTask(!ds.sertifikat.length, () => callApi('getUploadedCertificates', {}, 'GET').then(r => ds.sertifikat = normalizeArray(r)));
    addTask(!ds.peserta.length, () => callApi('getAllPeserta', {}, 'GET').then(r => ds.peserta = normalizeArray(r)));

    // Tim instruktur: coba semua endpoint yang mungkin (sinkron about.html)
    addTask(!ds.timInstruktur.length, () => callApi('getTimInstrukturList', {}, 'GET').then(r => { if (r && r.success) ds.timInstruktur = normalizeArray(r); }));
    addTask(!ds.timInstruktur.length, () => callApi('getTimInstruktur', {}, 'GET').then(r => { if (r && r.success) ds.timInstruktur = normalizeArray(r); }));
    addTask(!ds.timInstruktur.length, () => callApi('getInstrukturList', {}, 'GET').then(r => { if (r && r.success) ds.timInstruktur = normalizeArray(r); }));

    addTask(!ds.dokumentasi.length, () => callApi('getDokumentasiList', {}, 'GET').then(r => { if (r && r.success) ds.dokumentasi = normalizeArray(r); }));
    addTask(!ds.dokumentasi.length, () => callApi('getGaleri', {}, 'GET').then(r => { if (r && r.success) ds.dokumentasi = normalizeArray(r); }));
    addTask(!ds.dokumentasi.length, () => callApi('getAllAsset', {}, 'GET').then(r => { if (r && r.success) { const all = normalizeArray(r); ds.asset = all; const docs = all.filter(isDokumentasi); if (docs.length) ds.dokumentasi = docs; } }));

    addTask(!ds.skriningQuestions.length, () => getSkriningQuestions().then(q => { ds.skriningQuestions = Array.isArray(q) ? q : (q && Array.isArray(q.data) ? q.data : []); }));

    if (tasks.length > 0) await Promise.allSettled(tasks);

    try { ds.profilOrganisasi = await loadProfilOrganisasi(); } catch (e) { ds.profilOrganisasi = { ...DEFAULT_PROFIL_ORGANISASI }; }

    try {
      const lokasiFilter = (getEl('lpjLokasiFilter')?.value || '').trim().toLowerCase();
      const candidates = (ds.angkatan || []).filter(a => { if (!a || a.id == null) return false; if (!lokasiFilter) return true; return String(a.nama || a.nama_angkatan || '').toLowerCase().trim() === lokasiFilter; }).slice(0, 20);
      if (candidates.length > 0) {
        const galleryResults = await Promise.allSettled(candidates.map(a => fetchAngkatanGallery(a.id, forceRefresh)));
        const existingUrls = new Set((ds.dokumentasi || []).map(d => getFotoUrl(d)).filter(Boolean));
        galleryResults.forEach((res, idx) => {
          if (res.status !== 'fulfilled' || !Array.isArray(res.value)) return;
          const angkatan = candidates[idx];
          const namaAngkatan = String(angkatan.nama || angkatan.nama_angkatan || '').trim();
          res.value.forEach(img => {
            const u = getFotoUrl(img);
            if (!u || existingUrls.has(u)) return;
            ds.dokumentasi.push({ ...img, angkatan_id: angkatan.id, angkatan_nama: namaAngkatan || `Angkatan #${angkatan.id}`, keterangan: String(img.caption || img.keterangan || `Dokumentasi ${namaAngkatan || 'Kegiatan'}`).trim(), kategori: 'dokumentasi', source: 'angkatan' });
            existingUrls.add(u);
          });
        });
      }
    } catch (galleryErr) { /* silent */ }

    if (!ctx.mounted) return;

    if (!ds.dokumentasi.length && Array.isArray(ds.asset) && ds.asset.length) {
      const docs = ds.asset.filter(isDokumentasi);
      if (docs.length) ds.dokumentasi = docs;
    }

    // Debug log (opsional) untuk cek struktur tim instruktur
    try {
      if (ds.timInstruktur.length) {
        console.log('[LPJ] Sample instruktur:', ds.timInstruktur[0]);
        console.log('[LPJ] Foto URLs:', ds.timInstruktur.map(x => getFotoUrl(x)));
      }
    } catch (e) { /* silent */ }

    populateLokasiFilter();
    updateSummaryCards();
    renderA4Preview();
    setCacheStatus('Live');
  } catch (err) {
    setCacheStatus('Error');
    showToast('Gagal memuat data LPJ: ' + err.message, 'error');
  }
}

function populateLokasiFilter() {
  const sel = getEl('lpjLokasiFilter'); if (!sel) return;
  const current = sel.value; const set = new Set();
  (ctx.state.dataset.angkatan || []).forEach(a => { const nm = String(a.nama || a.nama_angkatan || '').trim(); if (nm) set.add(nm); });
  (ctx.state.dataset.peserta || []).forEach(p => { const loc = getPesertaLokasi(p); if (loc) set.add(loc); });
  const sorted = Array.from(set).sort();
  sel.innerHTML = '<option value="">Semua Angkatan / Lokasi PKD (Kompilasi Penuh)</option>' + sorted.map(l => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('');
  if (sorted.includes(current)) sel.value = current;
}

function getScopedData() {
  const lokasi = (getEl('lpjLokasiFilter')?.value || '').trim().toLowerCase();
  const ds = ctx.state.dataset;
  if (!lokasi) return { lokasiLabel: 'Semua Angkatan / Lokasi PKD', ...ds };

  const peserta = (ds.peserta || []).filter(p => getPesertaLokasi(p).toLowerCase() === lokasi);
  const namaSet = new Set(peserta.map(p => String(p.nama_lengkap || p.nama || '').toLowerCase().trim()).filter(Boolean));
  const idSet = new Set(peserta.map(p => String(p.id || '')).filter(Boolean));
  const match = (row) => {
    const rl = getPesertaLokasi(row).toLowerCase();
    if (rl && rl === lokasi) return true;
    const pid = String(row.peserta_id || row.pesertaId || '');
    if (pid && idSet.has(pid)) return true;
    const nm = String(row.nama_lengkap || row.peserta_nama || row.nama_peserta || row.nama || '').toLowerCase().trim();
    return nm ? namaSet.has(nm) : false;
  };

  return {
    lokasiLabel: getEl('lpjLokasiFilter')?.value || 'Lokasi Terpilih',
    peserta,
    angkatan: (ds.angkatan || []).filter(a => String(a.nama || a.nama_angkatan || '').toLowerCase().trim() === lokasi),
    kader: (ds.kader || []).filter(match),
    skrining: (ds.skrining || []).filter(match),
    skriningQuestions: ds.skriningQuestions || [],
    sesi: ds.sesi || [],
    absensi: (ds.absensi || []).filter(match),
    pretest: (ds.pretest || []).filter(match),
    posttest: (ds.posttest || []).filter(match),
    materi: ds.materi || [],
    informasi: ds.informasi || [],
    asset: ds.asset || [],
    dokumentasi: (ds.dokumentasi || []).filter(doc => {
      if (doc.angkatan_nama && String(doc.angkatan_nama).toLowerCase().trim() === lokasi) return true;
      if (doc.angkatan_id) {
        const targetAngkatan = (ds.angkatan || []).find(a => String(a.nama || a.nama_angkatan || '').toLowerCase().trim() === lokasi);
        if (targetAngkatan && String(targetAngkatan.id) === String(doc.angkatan_id)) return true;
      }
      const rl = getPesertaLokasi(doc).toLowerCase();
      if (rl && rl === lokasi) return true;
      if (!doc.angkatan_id && !doc.angkatan_nama && !rl) return true;
      return false;
    }),
    rtl: (ds.rtl || []).filter(match),
    ttd: (ds.ttd || []).filter(match),
    sertifikat: (ds.sertifikat || []).filter(match),
    timInstruktur: ds.timInstruktur || [],
    profilOrganisasi: ds.profilOrganisasi || { ...DEFAULT_PROFIL_ORGANISASI }
  };
}

function updateSummaryCards() {
  const d = getScopedData();
  const set = (id, v) => { const e = getEl(id); if (e) e.textContent = v; };
  set('lpjStatPeserta', `${d.peserta.length} / ${d.kader.length}`);
  set('lpjStatAbsensi', `${d.sesi.length} / ${d.absensi.length}`);
  set('lpjStatEvaluasi', `${d.pretest.length} / ${d.posttest.length}`);
  set('lpjStatRtl', `${d.rtl.length} / ${d.skrining.length}`);
  set('lpjStatTtdSert', `${d.ttd.length} / ${d.sertifikat.length}`);
  set('lpjStatTim', `${d.timInstruktur.length} / ${d.materi.length}`);
  set('lpjStatDokumentasi', `${d.dokumentasi.length}`);
  const withFoto = (d.timInstruktur || []).filter(x => getFotoUrl(x)).length;
  set('lpjStatInstrukturFoto', `${withFoto} / ${d.timInstruktur.length}`);
}

// ============================================================
//   FORM CONFIG & SHARE URL
// ============================================================
function getFormConfig() {
  const themeKey = getEl('lpjCoverTheme')?.value || DEFAULT_CONFIG.coverTheme;
  return {
    theme: COVER_THEMES[themeKey] || COVER_THEMES['emerald-exec'],
    judul: getEl('lpjJudulUtama')?.value.trim() || DEFAULT_CONFIG.judul,
    subJudul: getEl('lpjSubJudul')?.value.trim() || DEFAULT_CONFIG.subJudul,
    nomor: getEl('lpjNomorDokumen')?.value.trim() || '001/LPJ-PKD/2026',
    periode: getEl('lpjPeriode')?.value.trim() || '2026',
    penyelenggara: getEl('lpjPenyelenggara')?.value.trim() || DEFAULT_CONFIG.penyelenggara,
    ketuaPanitia: getEl('lpjKetuaPanitia')?.value.trim() || 'Ketua PC GP Ansor',
    sekretarisPanitia: getEl('lpjSekretarisPanitia')?.value.trim() || 'Sekretaris PC GP Ansor',
    koordinatorInstruktur: getEl('lpjKoordinatorInstruktur')?.value.trim() || 'Koordinator Instruktur',
    ringkasan: getEl('lpjRingkasanEksekutif')?.value.trim() || 'Laporan pertanggungjawaban ini disusun secara komprehensif sebagai bentuk akuntabilitas penyelenggaraan kegiatan pelatihan...'
  };
}

function getSharePayloadUrl() {
  const base = window.location.origin + (BASE_PATH || '/');
  const lokasi = getEl('lpjLokasiFilter')?.value || '';
  const nomor = getEl('lpjNomorDokumen')?.value.trim() || '';
  const periode = getEl('lpjPeriode')?.value.trim() || '';

  const s = ctx.state.signatures;
  let signedParam = '';
  if (s.ketua || s.sekretaris || s.instruktur) {
    const signers = [];
    if (s.ketua) signers.push('Ketua');
    if (s.sekretaris) signers.push('Sekretaris');
    if (s.instruktur) signers.push('Instruktur');
    signedParam = `&signed=true&by=${signers.join(',')}`;
  }

  const params = new URLSearchParams();
  params.set('doc', 'lpj');
  if (lokasi) params.set('pkd', lokasi);
  if (nomor) params.set('nomor', nomor);
  if (periode) params.set('periode', periode);

  return `${base}verifikasi.html?${params.toString()}${signedParam}`;
}

function buildWhatsAppShareUrl() {
  const cfg = getFormConfig();
  const d = getScopedData();
  const url = getSharePayloadUrl();
  const isSigned = (ctx.state.signatures.ketua || ctx.state.signatures.sekretaris || ctx.state.signatures.instruktur);

  const text = [
    `*${cfg.judul}*`, `${cfg.subJudul}`, '',
    `• *Nomor:* ${cfg.nomor}`, `• *Cakupan:* ${d.lokasiLabel}`, `• *Periode:* ${cfg.periode}`,
    `• *Status:* ${isSigned ? '✅ Telah Ditandatangani (Valid)' : 'Belum Ditandatangani'}`,
    '', 'Verifikasi & Dokumen Digital:', url
  ].join('\n');
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

// ============================================================
//   A4 BUILDING BLOCKS
// ============================================================
function tableBlock(headers, rows, t) {
  if (!rows || !rows.length) return `<div style="padding:16px;text-align:center;color:#94a3b8;font-style:italic;font-size:11px;border:1px dashed #cbd5e1;border-radius:8px;">Belum ada data</div>`;
  const th = headers.map(h => `<th style="padding:8px 10px;text-align:left;border-bottom:2px solid ${t.primary};font-size:10px;text-transform:uppercase;color:${t.primary};background:${t.bgTint};">${escapeHtml(h)}</th>`).join('');
  const tr = rows.map((r, i) => `<tr style="background:${i % 2 === 0 ? '#ffffff' : '#f8fafc'};">${r.map(c => `<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;font-size:11px;color:#334155;">${c}</td>`).join('')}</tr>`).join('');
  return `<table style="width:100%;border-collapse:collapse;border-radius:8px;overflow:hidden;"><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`;
}

function sectionHeader(num, title, t) {
  const numHtml = num ? `<div style="width:42px;height:42px;border-radius:12px;background:${t.primary};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:16px;flex-shrink:0;">${escapeHtml(num)}</div>` : '';
  return `<div style="display:flex;align-items:center;gap:14px;margin:0 0 18px;padding-bottom:12px;border-bottom:3px solid ${t.accent};">
    ${numHtml}
    <h2 style="margin:0;font-size:18px;font-weight:800;color:${t.primary};">${escapeHtml(title)}</h2>
  </div>`;
}

function pageShell(inner, t, num, total, docTitle, forPrint) {
  const printStyle = forPrint ? '' : 'box-shadow:0 12px 32px rgba(15,23,42,0.14);border-radius:6px;overflow:hidden;margin-bottom:24px;';
  const breakRule = forPrint ? 'page-break-after:always;' : '';
  return `<div class="lpj-a4-page" style="background:#fff;color:#0f172a;font-family:'Segoe UI',Inter,Arial,sans-serif;min-height:1122px;padding:52px 56px 68px;position:relative;${printStyle}${breakRule}">
    <div style="position:absolute;top:24px;left:56px;right:56px;display:flex;justify-content:space-between;font-size:9px;color:${t.textMuted};border-bottom:1px solid #e2e8f0;padding-bottom:6px;">
      <span style="font-weight:700;text-transform:uppercase;">${escapeHtml(docTitle)}</span><span>Halaman ${escapeHtml(String(num))} / ${escapeHtml(String(total))}</span>
    </div>
    <div style="margin-top:36px;">${inner}</div>
    <div style="position:absolute;bottom:28px;left:56px;right:56px;display:flex;justify-content:space-between;font-size:9px;color:#94a3b8;border-top:1px solid #e2e8f0;padding-top:8px;">
      <span>${escapeHtml(DEFAULT_CONFIG.penyelenggara)}</span><span>Dicetak: ${escapeHtml(formatDateTimeID(new Date().toISOString()))}</span>
    </div>
  </div>`;
}

// ============================================================
//   COVER PAGE — MODERN EXECUTIVE REDESIGN
// ============================================================
function buildCoverPage(t, cfg, d, qrDataUrl, forPrint) {
  const printStyle = forPrint ? '' : 'box-shadow:0 12px 32px rgba(15,23,42,0.14);border-radius:6px;overflow:hidden;margin-bottom:24px;';
  const breakRule = forPrint ? 'page-break-after:always;' : '';
  const dateStr = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

  return `<div class="lpj-a4-page lpj-cover-page" style="background:#ffffff;color:#0f172a;font-family:'Segoe UI',Inter,Arial,sans-serif;min-height:1122px;position:relative;display:flex;flex-direction:column;${printStyle}${breakRule}">
    
    <!-- 1. TOP ACCENT BAR -->
    <div style="height:16px;background:linear-gradient(90deg, ${t.primary} 0%, ${t.secondary} 50%, ${t.accent} 100%); width:100%;"></div>

    <!-- 2. BACKGROUND GEOMETRIC DECORATION -->
    <div style="position:absolute;top:16px;right:0;width:320px;height:380px;background:${t.bgTint};border-bottom-left-radius:160px;z-index:0;opacity:0.6;"></div>
    <div style="position:absolute;bottom:0;left:0;width:250px;height:250px;background:${t.bgTint};border-top-right-radius:180px;z-index:0;opacity:0.4;"></div>
    <div style="position:absolute;top:16px;left:56px;width:4px;height:140px;background:${t.accent};z-index:1;"></div>

    <!-- 3. HEADER SECTION -->
    <div style="padding:56px 56px 0 76px;position:relative;z-index:2;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:30px;">
        <div>
          <img src="/bisaa/LOGOANSOR.webp" alt="Logo GP Ansor" style="height:80px;margin-bottom:16px;display:block;object-fit:contain;">
          <div style="font-size:12px;font-weight:800;letter-spacing:0.15em;text-transform:uppercase;color:${t.accent};margin-bottom:4px;">
            ${escapeHtml(cfg.penyelenggara.split(' ').slice(0, 3).join(' '))}
          </div>
          <div style="font-size:14px;font-weight:800;color:${t.primary};letter-spacing:0.05em;">
            ${escapeHtml(cfg.penyelenggara.split(' ').slice(3).join(' '))}
          </div>
        </div>
        <div style="text-align:right;padding-top:10px;">
          <div style="font-size:9px;font-weight:700;letter-spacing:0.15em;text-transform:uppercase;color:${t.textMuted};margin-bottom:4px;">Nomor Dokumen</div>
          <div style="font-size:12px;font-weight:800;color:${t.primary};border-bottom:2px solid ${t.accent};padding-bottom:4px;display:inline-block;">
            ${escapeHtml(cfg.nomor)}
          </div>
        </div>
      </div>
    </div>

    <!-- 4. MAIN TITLE SECTION -->
    <div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 56px;position:relative;z-index:2;">
      <div style="display:flex;align-items:center;gap:16px;margin-bottom:24px;">
        <div style="width:40px;height:1px;background:${t.accentSoft};"></div>
        <div style="font-size:11px;font-weight:700;letter-spacing:0.25em;text-transform:uppercase;color:${t.textMuted};">Dokumen Resmi</div>
        <div style="width:40px;height:1px;background:${t.accentSoft};"></div>
      </div>
      <h1 style="margin:0 0 16px;font-size:38px;font-weight:900;line-height:1.1;color:${t.primary};letter-spacing:-0.02em;max-width:600px;">
        ${escapeHtml(cfg.judul)}
      </h1>
      <div style="width:80px;height:4px;background:${t.accent};border-radius:2px;margin:0 auto 24px;"></div>
      <p style="margin:0;font-size:18px;font-weight:600;color:${t.secondary};line-height:1.5;max-width:500px;">
        ${escapeHtml(cfg.subJudul)}
      </p>
    </div>

    <!-- 5. FOOTER SECTION -->
    <div style="padding:0 56px 56px 76px;position:relative;z-index:2;">
      <div style="display:flex;justify-content:space-between;align-items:flex-end;">
        <div>
          <div style="font-size:9px;font-weight:800;letter-spacing:0.15em;text-transform:uppercase;color:${t.textMuted};margin-bottom:6px;">Periode Pelaksanaan</div>
          <div style="font-size:20px;font-weight:800;color:${t.primary};margin-bottom:8px;">${escapeHtml(cfg.periode)}</div>
          <div style="font-size:10px;color:${t.textMuted};">Dicetak: ${escapeHtml(dateStr)}</div>
        </div>
        <div style="display:flex;align-items:center;gap:16px;">
          <div style="text-align:right;">
            <div style="font-size:10px;font-weight:700;color:${t.primary};margin-bottom:2px;">Verifikasi Digital</div>
            <div style="font-size:8px;color:${t.textMuted};max-width:120px;line-height:1.3;">Scan QR untuk memvalidasi keaslian dokumen ini.</div>
          </div>
          ${qrDataUrl
            ? `<div style="background:#fff;padding:6px;border:2px solid ${t.accentSoft};border-radius:12px;box-shadow:0 4px 12px rgba(0,0,0,0.05);">
                 <img src="${qrDataUrl}" alt="QR Verifikasi" referrerpolicy="no-referrer" style="width:80px;height:80px;display:block;">
               </div>`
            : `<div style="width:92px;height:92px;background:${t.bgTint};border:2px dashed ${t.accentSoft};border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:9px;color:${t.textMuted};text-align:center;">QR<br>Verifikasi</div>`}
        </div>
      </div>
    </div>
    <div style="position:absolute;bottom:0;left:0;right:0;height:8px;background:${t.primary};"></div>
  </div>`;
}

// ============================================================
//   TABLE OF CONTENTS PAGE (NEW)
// ============================================================
function buildTocPage(t, cfg, d, sections, pageMap, forPrint, pageNum, totalPages) {
  const tocItems = [
    { key: 'ringkasan', num: 'i', title: 'Ringkasan Eksekutif' },
    { key: 'peserta', num: '1', title: 'Peserta & Angkatan PKD' },
    { key: 'kader', num: '2', title: 'Database Kader' },
    { key: 'skrining', num: '3', title: 'Hasil Skrining' },
    { key: 'absensi', num: '4', title: 'Sesi & Rekap Absensi' },
    { key: 'evaluasi', num: '5', title: 'Evaluasi Pre-Test & Post-Test' },
    { key: 'materi_info', num: '6', title: 'Materi, Informasi & Aset Digital' },
    { key: 'rtl', num: '7', title: 'Rencana Tindak Lanjut (RTL) & Penugasan' },
    { key: 'ttd_sertifikat', num: '8', title: 'Tanda Tangan & Sertifikat Digital' },
    { key: 'tim_instruktur', num: '9', title: 'Susunan Tim Instruktur' },
    { key: 'dokumentasi', num: '10', title: 'Foto Dokumentasi Kegiatan' },
    { key: 'profil_organisasi', num: '11', title: 'Profil Organisasi & Tentang Kami' },
    { key: 'pengesahan', num: '✓', title: 'Lembar Pengesahan' }
  ];

  const rows = tocItems
    .filter(item => item.key === 'ringkasan' || item.key === 'pengesahan' || sections.has(item.key))
    .map(item => {
      const pg = pageMap[item.key] || '—';
      return `<tr style="border-bottom:1px solid #e2e8f0;">
        <td style="padding:10px 8px;font-size:11px;font-weight:800;color:${t.accent};width:44px;text-align:center;">${escapeHtml(item.num)}</td>
        <td style="padding:10px 8px;font-size:11px;color:${t.textMain};font-weight:500;">${escapeHtml(item.title)}</td>
        <td style="padding:10px 8px;font-size:11px;font-weight:700;color:${t.primary};width:64px;text-align:right;">${escapeHtml(String(pg))}</td>
      </tr>`;
    }).join('');

  const inner = `
    ${sectionHeader('', 'Daftar Isi', t)}
    <div style="font-size:10px;color:${t.textMuted};margin-bottom:14px;font-style:italic;">
      Dokumen ini terdiri dari ${totalPages} halaman. Nomor halaman mengacu pada urutan cetak A4.
    </div>
    <table style="width:100%;border-collapse:collapse;border-top:2px solid ${t.primary};border-bottom:2px solid ${t.primary};">
      <thead>
        <tr style="background:${t.bgTint};">
          <th style="padding:10px 8px;font-size:10px;text-transform:uppercase;color:${t.primary};text-align:center;letter-spacing:0.05em;">No</th>
          <th style="padding:10px 8px;font-size:10px;text-transform:uppercase;color:${t.primary};text-align:left;letter-spacing:0.05em;">Bab / Bagian</th>
          <th style="padding:10px 8px;font-size:10px;text-transform:uppercase;color:${t.primary};text-align:right;letter-spacing:0.05em;">Hal</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="margin-top:20px;padding:12px;background:${t.bgTint};border-radius:8px;border-left:3px solid ${t.accent};font-size:10px;color:${t.textMuted};line-height:1.6;">
      <strong style="color:${t.primary};">Catatan:</strong> Bab yang tidak dicentang pada panel konfigurasi tidak akan muncul di dokumen ini. Untuk menambah/mengurangi bab, atur pada bagian <em>Cakupan Bab Seluruh Menu Admin</em>.
    </div>`;

  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

// ============================================================
//   SECTION PAGES
// ============================================================
function buildRingkasanPage(t, cfg, d, approvedPeserta, layak, avgPre, avgPost, rtlDone, forPrint, pageNum, totalPages) {
  const inner = `
    ${sectionHeader('i', 'Ringkasan Eksekutif', t)}
    <p style="font-size:12px;line-height:1.8;color:${t.textMain};text-align:justify;margin:0 0 24px;">${escapeHtml(cfg.ringkasan)}</p>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;">
      ${[
        ['Peserta Terdaftar (Approved)', `${approvedPeserta} / ${d.peserta.length}`],
        ['Hasil Skrining Layak', `${layak} / ${d.skrining.length}`],
        ['Rata-rata Pre-Test', avgPre],
        ['Rata-rata Post-Test', avgPost],
        ['RTL Diselesaikan', `${rtlDone} / ${d.rtl.length}`]
      ].map(([k, v]) => `<div style="padding:16px;background:${t.bgTint};border-left:4px solid ${t.accent};border-radius:8px;">
        <div style="font-size:10px;text-transform:uppercase;color:${t.textMuted};font-weight:700;">${escapeHtml(k)}</div>
        <div style="font-size:20px;font-weight:800;color:${t.primary};margin-top:4px;">${escapeHtml(String(v))}</div>
      </div>`).join('')}
    </div>`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildPesertaPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const withFoto = d.peserta.filter(p => getFotoUrl(p));
  const noFoto = d.peserta.length - withFoto.length;
  const display = d.peserta.slice(0, 12);
  const cards = display.map(p => {
    const nama = getNamaLengkap(p);
    const lokasi = getPesertaLokasi(p) || '-';
    const status = p.status || '—';
    const kontak = p.no_hp || p.telepon || p.kontak || p.email || '';
    return buildProfileCard(nama, lokasi, getFotoUrl(p), t,
      `<div style="font-size:8px;color:${t.textMuted};margin-top:3px;">${escapeHtml(String(status))}${kontak ? ' · ' + escapeHtml(String(kontak)) : ''}</div>`);
  }).join('');

  const tableRows = d.peserta.slice(0, 40).map((p, i) => [
    i + 1,
    escapeHtml(getNamaLengkap(p)),
    escapeHtml(getPesertaLokasi(p) || '-'),
    escapeHtml(p.status || '-')
  ]);

  const inner = `${sectionHeader('1', 'Peserta & Angkatan PKD', t)}
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:16px;">
      <div style="padding:12px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Total Peserta</div><div style="font-size:22px;font-weight:800;color:${t.primary};">${d.peserta.length}</div></div>
      <div style="padding:12px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Dengan Foto</div><div style="font-size:22px;font-weight:800;color:#047857;">${withFoto.length}</div></div>
      <div style="padding:12px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Tanpa Foto</div><div style="font-size:22px;font-weight:800;color:#b45309;">${noFoto}</div></div>
    </div>
    ${cards ? `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:16px;">${cards}</div>` : ''}
    <div style="font-size:10px;color:${t.textMuted};margin-bottom:8px;font-weight:700;text-transform:uppercase;">Tabel Rekap Peserta</div>
    ${tableBlock(['No', 'Nama', 'Angkatan', 'Status'], tableRows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildKaderPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const rows = d.kader.slice(0, 50).map((k, i) => [
    i + 1,
    escapeHtml(getNamaLengkap(k)),
    escapeHtml(k.jabatan || k.posisi || '-'),
    escapeHtml(k.status || '-')
  ]);
  const inner = `${sectionHeader('2', 'Database Kader', t)}
    <p style="font-size:11px;color:${t.textMuted};margin:0 0 14px;">Total ${d.kader.length} kader.</p>
    ${tableBlock(['No', 'Nama', 'Jabatan', 'Status'], rows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildSkriningPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const list = d.skrining || [];
  const questions = getSkriningQuestionList(d);

  const layak = list.filter(s => String(s.hasil || '').toLowerCase() === 'layak').length;
  const tidakLayak = list.filter(s => String(s.hasil || '').toLowerCase() === 'tidak layak').length;
  const perluLanjut = list.filter(s => String(s.hasil || '').toLowerCase().includes('lanjut')).length;

  let detailCards = '';
  if (list.length > 0) {
    detailCards = list.map((s, idx) => {
      const data = parseDataJson(s);

      const allKeys = new Set(questions.map(q => q.teks).filter(Boolean));
      Object.keys(data).forEach(k => {
        const trimmed = String(k).trim();
        if (trimmed) allKeys.add(trimmed);
      });

      const answerRows = Array.from(allKeys).map(key => {
        let val = '';

        if (data[key] !== undefined && data[key] !== null) {
          val = String(data[key]);
        } else {
          const normalize = (str) => String(str).toLowerCase().replace(/[^a-z0-9]/g, '');
          const normKey = normalize(key);

          for (const dk of Object.keys(data)) {
            const normDk = normalize(dk);
            if (normDk === normKey || (normDk.includes(normKey) && normKey.length > 3) || (normKey.includes(normDk) && normDk.length > 3)) {
              val = String(data[dk]);
              break;
            }
          }
        }

        if (!val) {
          const lower = String(key).toLowerCase();
          if (lower.includes('nama')) val = s.nama || '-';
          else if (lower.includes('alamat')) val = s.alamat || s.asal || '-';
          else if (lower.includes('tanggal')) val = s.timestamp || s.tanggal || '-';
        }

        const displayVal = val.trim() ? escapeHtml(val) : '<span style="color:#cbd5e1;">—</span>';

        return `<div style="display:flex;flex-direction:column;padding:8px 0;border-bottom:1px dashed #e2e8f0;break-inside:avoid;">
          <div style="font-size:8.5px;font-weight:700;color:${t.textMuted};text-transform:uppercase;letter-spacing:0.02em;margin-bottom:2px;">${escapeHtml(key)}</div>
          <div style="font-size:10px;color:${t.textMain};line-height:1.4;">${displayVal}</div>
        </div>`;
      }).join('');

      const h = String(s.hasil || 'Belum').toLowerCase();
      let badgeColor = '#64748b';
      let badgeBg = '#f1f5f9';
      if (h === 'layak') { badgeColor = '#15803d'; badgeBg = '#dcfce7'; }
      else if (h === 'tidak layak') { badgeColor = '#b91c1c'; badgeBg = '#fee2e2'; }
      else if (h.includes('lanjut')) { badgeColor = '#b45309'; badgeBg = '#fef3c7'; }

      const tglStr = s.timestamp ? String(s.timestamp).substring(0, 10) : '';

      return `<div style="background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin-bottom:12px;break-inside:avoid;page-break-inside:avoid;box-shadow:0 2px 4px rgba(0,0,0,0.02);">

        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px;padding-bottom:10px;border-bottom:2px solid ${t.accentSoft};">
          <div style="display:flex;align-items:center;gap:10px;">
            <div style="width:28px;height:28px;border-radius:50%;background:${t.primary};color:#fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;">${idx + 1}</div>
            <div>
              <div style="font-size:13px;font-weight:800;color:${t.primary};">${escapeHtml(s.nama || '-')}</div>
              <div style="font-size:9px;color:${t.textMuted};margin-top:2px;">
                ${escapeHtml(s.alamat || s.asal || '-')} ${tglStr ? '· ' + escapeHtml(tglStr) : ''}
              </div>
            </div>
          </div>
          <span style="display:inline-block;padding:4px 12px;border-radius:999px;background:${badgeBg};color:${badgeColor};font-weight:800;font-size:10px;white-space:nowrap;border:1px solid ${badgeColor}30;">
            ${escapeHtml(s.hasil || 'Belum')}
          </span>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 20px;">
          ${answerRows}
        </div>

        ${s.catatan ? `<div style="margin-top:10px;padding:8px 10px;background:${t.bgTint};border-radius:6px;font-size:9.5px;color:${t.textMuted};border-left:3px solid ${t.accent};"><strong style="color:${t.primary};">Catatan:</strong> ${escapeHtml(s.catatan)}</div>` : ''}
      </div>`;
    }).join('');
  }

  const inner = `
    ${sectionHeader('3', 'Hasil Skrining', t)}
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:20px;">
      <div style="padding:14px;background:${t.bgTint};border-radius:10px;text-align:center;border:1px solid #e2e8f0;">
        <div style="font-size:24px;font-weight:800;color:${t.primary};">${list.length}</div>
        <div style="font-size:9px;text-transform:uppercase;color:${t.textMuted};font-weight:700;margin-top:2px;">Total Skrining</div>
      </div>
      <div style="padding:14px;background:#dcfce7;border-radius:10px;text-align:center;border:1px solid #bbf7d0;">
        <div style="font-size:24px;font-weight:800;color:#15803d;">${layak}</div>
        <div style="font-size:9px;text-transform:uppercase;color:#166534;font-weight:700;margin-top:2px;">Layak</div>
      </div>
      <div style="padding:14px;background:#fee2e2;border-radius:10px;text-align:center;border:1px solid #fecaca;">
        <div style="font-size:24px;font-weight:800;color:#b91c1c;">${tidakLayak}</div>
        <div style="font-size:9px;text-transform:uppercase;color:#991b1b;font-weight:700;margin-top:2px;">Tidak Layak</div>
      </div>
      <div style="padding:14px;background:#fef3c7;border-radius:10px;text-align:center;border:1px solid #fde68a;">
        <div style="font-size:24px;font-weight:800;color:#b45309;">${perluLanjut}</div>
        <div style="font-size:9px;text-transform:uppercase;color:#92400e;font-weight:700;margin-top:2px;">Perlu Lanjut</div>
      </div>
    </div>

    ${detailCards
      ? `<div style="font-size:10px;color:${t.textMuted};margin:0 0 10px;font-weight:700;text-transform:uppercase;">Detail Jawaban Peserta</div>${detailCards}`
      : `<div style="padding:24px;text-align:center;color:#94a3b8;font-style:italic;font-size:11px;border:1px dashed #cbd5e1;border-radius:8px;">Belum ada data skrining yang tersimpan.</div>`}
  `;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildAbsensiPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const sesiRows = d.sesi.map((s, i) => {
    const cnt = d.absensi.filter(a => String(a.sesi_id || a.sesiId || '') === String(s.id || '')).length;
    return [i + 1, escapeHtml(s.nama_sesi || s.nama || s.judul || '-'), escapeHtml(s.tanggal || s.tgl || '-'), cnt];
  });
  const inner = `${sectionHeader('4', 'Sesi & Rekap Absensi', t)}
    <p style="font-size:11px;color:${t.textMuted};margin:0 0 14px;">Total ${d.sesi.length} sesi dengan ${d.absensi.length} kehadiran.</p>
    ${tableBlock(['No', 'Sesi', 'Tanggal', 'Hadir'], sesiRows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildEvaluasiPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const avgPre = computeAvgScore(d.pretest);
  const avgPost = computeAvgScore(d.posttest);
  const diff = (parseFloat(avgPost) - parseFloat(avgPre)).toFixed(1);
  const inner = `${sectionHeader('5', 'Evaluasi Pre-Test & Post-Test', t)}
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:16px;margin-bottom:20px;">
      <div style="padding:24px;background:${t.accentSoft};border-radius:12px;text-align:center;">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Rata-rata Pre-Test</div>
        <div style="font-size:36px;font-weight:800;color:${t.primary};margin:8px 0;">${avgPre}</div>
        <div style="font-size:11px;color:${t.textMuted};">${d.pretest.length} responden</div>
      </div>
      <div style="padding:24px;background:${t.accentSoft};border-radius:12px;text-align:center;">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Rata-rata Post-Test</div>
        <div style="font-size:36px;font-weight:800;color:${t.primary};margin:8px 0;">${avgPost}</div>
        <div style="font-size:11px;color:${t.textMuted};">${d.posttest.length} responden</div>
      </div>
    </div>
    <div style="padding:14px;background:${t.bgTint};border-radius:10px;font-size:11px;color:${t.textMuted};">
      <strong style="color:${t.primary};">Peningkatan rata-rata:</strong> ${diff} poin.
    </div>`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildMateriInfoPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const rows = d.materi.slice(0, 30).map((m, i) => [
    i + 1, escapeHtml(m.judul || m.nama || '-'), escapeHtml(m.kategori || m.tipe || '-')
  ]);
  const inner = `${sectionHeader('6', 'Materi, Informasi & Aset Digital', t)}
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:18px;">
      ${[['Materi', d.materi.length], ['Informasi', d.informasi.length], ['Aset Digital', d.asset.length]].map(([k, v]) =>
        `<div style="padding:16px;background:${t.bgTint};border-radius:10px;text-align:center;"><div style="font-size:26px;font-weight:800;color:${t.primary};">${v}</div><div style="font-size:10px;text-transform:uppercase;color:${t.textMuted};font-weight:700;">${escapeHtml(k)}</div></div>`
      ).join('')}
    </div>
    ${tableBlock(['No', 'Judul Materi', 'Kategori'], rows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildRtlPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const rows = d.rtl.slice(0, 50).map((r, i) => [
    i + 1, escapeHtml(r.peserta_nama || r.nama || '-'), escapeHtml(r.rencana || r.deskripsi || r.judul || '-'), escapeHtml(r.status || '-')
  ]);
  const inner = `${sectionHeader('7', 'Rencana Tindak Lanjut (RTL) & Penugasan', t)}
    <p style="font-size:11px;color:${t.textMuted};margin:0 0 14px;">Total ${d.rtl.length} RTL tercatat.</p>
    ${tableBlock(['No', 'Peserta', 'Rencana', 'Status'], rows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildTtdSertPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const rows = d.sertifikat.slice(0, 50).map((s, i) => [
    i + 1, escapeHtml(s.peserta_nama || s.nama || '-'), escapeHtml(s.nomor_sertifikat || '-'), escapeHtml(s.status || '-')
  ]);
  const inner = `${sectionHeader('8', 'Tanda Tangan & Sertifikat Digital', t)}
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-bottom:18px;">
      <div style="padding:16px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Total TTD</div><div style="font-size:26px;font-weight:800;color:${t.primary};">${d.ttd.length}</div></div>
      <div style="padding:16px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Sertifikat Terbit</div><div style="font-size:26px;font-weight:800;color:${t.primary};">${d.sertifikat.length}</div></div>
    </div>
    ${tableBlock(['No', 'Nama', 'No. Sertifikat', 'Status'], rows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildTimInstrukturPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const list = d.timInstruktur || [];
  const withFoto = list.filter(x => getFotoUrl(x)).length;
  const withBio = list.filter(x => getDeskripsiInstruktur(x)).length;

  const cards = list.map(x => {
    const nama = getNamaLengkap(x);
    const peran = getPeranInstruktur(x);
    const bio = getDeskripsiInstruktur(x);
    const kontak = getKontakInstruktur(x);
    const foto = getFotoUrl(x);
    const initials = getInitials(nama);

    const fotoHtml = foto
      ? `<img src="${escapeHtml(foto)}" alt="${escapeHtml(nama)}" referrerpolicy="no-referrer" crossorigin="anonymous" style="width:80px;height:80px;border-radius:50%;object-fit:cover;border:3px solid ${t.accentSoft};display:block;margin:0 auto 10px;background:${t.bgTint};" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"><div style="width:80px;height:80px;border-radius:50%;background:${t.bgTint};border:3px solid ${t.accentSoft};margin:0 auto 10px;display:none;align-items:center;justify-content:center;font-size:24px;font-weight:800;color:${t.primary};">${initials}</div>`
      : `<div style="width:80px;height:80px;border-radius:50%;background:${t.bgTint};border:3px solid ${t.accentSoft};margin:0 auto 10px;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;color:${t.primary};">${initials}</div>`;

    return `<div style="text-align:center;padding:14px 10px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;break-inside:avoid;">
      ${fotoHtml}
      <div style="font-size:11px;font-weight:800;color:${t.primary};line-height:1.3;margin-bottom:3px;">${escapeHtml(nama)}</div>
      <div style="font-size:9px;font-weight:700;color:${t.secondary};text-transform:uppercase;letter-spacing:0.03em;margin-bottom:6px;">${escapeHtml(peran)}</div>
      ${bio ? `<div style="font-size:9px;color:${t.textMuted};line-height:1.4;margin-bottom:6px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;">${escapeHtml(bio)}</div>` : ''}
      ${kontak ? `<div style="font-size:8px;color:${t.textMuted};padding-top:6px;border-top:1px solid #e2e8f0;"><i style="font-style:normal;">☎</i> ${escapeHtml(kontak)}</div>` : ''}
    </div>`;
  }).join('');

  const tableRows = list.map((x, i) => [
    i + 1, escapeHtml(getNamaLengkap(x)), escapeHtml(getPeranInstruktur(x)), escapeHtml(getKontakInstruktur(x) || '-'), getFotoUrl(x) ? '✓' : '—'
  ]);

  const inner = `${sectionHeader('9', 'Susunan Tim Instruktur', t)}
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px;">
      <div style="padding:12px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Total Instruktur</div><div style="font-size:22px;font-weight:800;color:${t.primary};">${list.length}</div></div>
      <div style="padding:12px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Dengan Foto</div><div style="font-size:22px;font-weight:800;color:#047857;">${withFoto}</div></div>
      <div style="padding:12px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Dengan Bio</div><div style="font-size:22px;font-weight:800;color:${t.primary};">${withBio}</div></div>
    </div>
    ${cards ? `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:16px;">${cards}</div>` : ''}
    <div style="font-size:10px;color:${t.textMuted};margin-bottom:8px;font-weight:700;text-transform:uppercase;">Tabel Rekap</div>
    ${tableBlock(['No', 'Nama', 'Peran', 'Kontak', 'Foto'], tableRows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildDokumentasiPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const allDocs = (d.dokumentasi || []).slice(0, 60);
  const withFoto = allDocs.filter(x => getFotoUrl(x)).length;
  const groups = {};
  allDocs.forEach(doc => {
    const key = String(doc.angkatan_nama || doc.angkatan || doc.lokasi_pkd || 'Umum').trim() || 'Umum';
    if (!groups[key]) groups[key] = [];
    groups[key].push(doc);
  });

  const groupBlocks = Object.keys(groups).sort().map(namaGroup => {
    const items = groups[namaGroup].slice(0, 9);
    const totalInGroup = groups[namaGroup].length;

    const cards = items.map(doc => {
      const url = getFotoUrl(doc);
      const ket = doc.keterangan || doc.caption || doc.deskripsi || doc.judul || doc.nama || 'Dokumentasi Kegiatan';
      const tanggal = doc.tanggal || doc.tgl || doc.created_at || doc.uploaded_at || '';
      return `<div style="break-inside:avoid;background:#fff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
        ${url
          ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(ket)}" referrerpolicy="no-referrer" crossorigin="anonymous" style="width:100%;height:110px;object-fit:cover;display:block;background:${t.bgTint};" onerror="this.onerror=null;this.style.display='none';this.parentElement.insertAdjacentHTML('afterbegin','<div style=&quot;height:110px;background:${t.bgTint};display:flex;align-items:center;justify-content:center;color:${t.textMuted};font-size:9px;&quot;>Foto tidak dapat dimuat</div>');">`
          : `<div style="height:110px;background:${t.bgTint};display:flex;align-items:center;justify-content:center;color:${t.textMuted};font-size:9px;">Foto Tidak Tersedia</div>`}
        <div style="padding:5px 7px 6px;">
          <div style="font-size:8.5px;font-weight:700;color:${t.primary};line-height:1.3;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">${escapeHtml(ket.substring(0, 80))}</div>
          ${tanggal ? `<div style="font-size:7.5px;color:${t.textMuted};margin-top:1px;">${escapeHtml(String(tanggal).substring(0, 20))}</div>` : ''}
        </div>
      </div>`;
    }).join('');

    return `<div style="margin-bottom:16px;break-inside:avoid;">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;padding-bottom:6px;border-bottom:1px solid ${t.accentSoft};">
        <div style="width:6px;height:6px;border-radius:50%;background:${t.accent};"></div>
        <div style="font-size:11px;font-weight:800;color:${t.primary};">${escapeHtml(namaGroup)}</div>
        <div style="font-size:9px;color:${t.textMuted};margin-left:auto;">${totalInGroup} foto</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">${cards}</div>
      ${totalInGroup > 9 ? `<div style="font-size:8px;color:${t.textMuted};text-align:center;margin-top:6px;font-style:italic;">+${totalInGroup - 9} foto lain tidak ditampilkan di halaman ini</div>` : ''}
    </div>`;
  }).join('');

  const inner = `${sectionHeader('10', 'Foto Dokumentasi Kegiatan', t)}
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px;">
      <div style="padding:10px;background:${t.bgTint};border-radius:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:${t.primary};">${d.dokumentasi.length}</div><div style="font-size:9px;text-transform:uppercase;color:${t.textMuted};font-weight:700;">Total Foto</div></div>
      <div style="padding:10px;background:${t.bgTint};border-radius:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:#047857;">${withFoto}</div><div style="font-size:9px;text-transform:uppercase;color:${t.textMuted};font-weight:700;">Tersedia</div></div>
      <div style="padding:10px;background:${t.bgTint};border-radius:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:${t.primary};">${Object.keys(groups).length}</div><div style="font-size:9px;text-transform:uppercase;color:${t.textMuted};font-weight:700;">Angkatan</div></div>
      <div style="padding:10px;background:${t.bgTint};border-radius:10px;text-align:center;"><div style="font-size:20px;font-weight:800;color:${t.primary};">${d.asset.length}</div><div style="font-size:9px;text-transform:uppercase;color:${t.textMuted};font-weight:700;">Aset Digital</div></div>
    </div>
    ${allDocs.length
      ? groupBlocks + (d.dokumentasi.length > 60 ? `<div style="font-size:9px;color:${t.textMuted};text-align:center;font-style:italic;margin-top:8px;">… dan ${d.dokumentasi.length - 60} foto lainnya tidak ditampilkan</div>` : '')
      : `<div style="padding:20px;text-align:center;color:#94a3b8;font-style:italic;font-size:11px;border:1px dashed #cbd5e1;border-radius:8px;">Belum ada foto dokumentasi tersimpan. Upload melalui menu <strong>Angkatan PKD → Detail → Galeri</strong>.</div>`}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildProfilOrganisasiPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const profil = d.profilOrganisasi || DEFAULT_PROFIL_ORGANISASI;
  const inner = `
    ${sectionHeader('11', 'Profil Organisasi & Tentang Kami', t)}
    <div style="display:grid;grid-template-columns:1fr;gap:16px;">
      <div style="padding:20px;background:${t.bgTint};border-radius:12px;border-left:4px solid ${t.accent};">
        <div style="font-size:11px;font-weight:800;color:${t.primary};text-transform:uppercase;margin-bottom:8px;">${escapeHtml(profil.judul)}</div>
        <p style="font-size:11px;line-height:1.8;color:${t.textMain};text-align:justify;margin:0;">${escapeHtml(profil.isi)}</p>
      </div>
      ${profil.visi ? `<div style="padding:16px;background:#fff;border:1px solid ${t.accentSoft};border-radius:10px;"><div style="font-size:10px;font-weight:800;color:${t.secondary};text-transform:uppercase;margin-bottom:6px;">Visi</div><div style="font-size:11px;color:${t.textMain};line-height:1.7;">${escapeHtml(profil.visi)}</div></div>` : ''}
      ${profil.misi ? `<div style="padding:16px;background:#fff;border:1px solid ${t.accentSoft};border-radius:10px;"><div style="font-size:10px;font-weight:800;color:${t.secondary};text-transform:uppercase;margin-bottom:6px;">Misi</div><div style="font-size:11px;color:${t.textMain};line-height:1.7;">${escapeHtml(profil.misi)}</div></div>` : ''}
    </div>`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

function buildPengesahanPage(t, cfg, d, shareUrl, qrDataUrl, forPrint, pageNum, totalPages) {
  const s = ctx.state.signatures;
  const getSigHtml = (base64) => base64 ? `<img src="${base64}" alt="TTD" referrerpolicy="no-referrer" style="height:60px;object-fit:contain;margin:0 auto 8px;display:block;">` : `<div style="height:60px;"></div>`;

  const inner = `
    ${sectionHeader('✓', 'Lembar Pengesahan', t)}
    <p style="font-size:12px;line-height:1.8;text-align:justify;color:${t.textMain};margin-bottom:32px;">
      Dokumen Laporan Pertanggungjawaban ini disusun dan disahkan secara digital sebagai bentuk akuntabilitas resmi pelaksanaan kegiatan Bidang Kaderisasi PKD GP Ansor Kabupaten Bantul. Keabsahan dokumen dapat diverifikasi melalui QR Code di bawah ini.
    </p>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-bottom:40px;">
      <div style="text-align:center;padding:20px 10px;background:${t.bgTint};border-radius:12px;border:1px solid ${t.accentSoft};">
        <div style="font-size:10px;color:${t.textMuted};margin-bottom:10px;font-weight:600;">Ketua PC GP Ansor</div>
        ${getSigHtml(s.ketua)}
        <div style="font-size:12px;font-weight:800;color:${t.primary};border-top:2px solid ${t.primary};padding-top:8px;">${escapeHtml(cfg.ketuaPanitia)}</div>
      </div>
      <div style="text-align:center;padding:20px 10px;background:${t.bgTint};border-radius:12px;border:1px solid ${t.accentSoft};">
        <div style="font-size:10px;color:${t.textMuted};margin-bottom:10px;font-weight:600;">Sekretaris PC GP Ansor</div>
        ${getSigHtml(s.sekretaris)}
        <div style="font-size:12px;font-weight:800;color:${t.primary};border-top:2px solid ${t.primary};padding-top:8px;">${escapeHtml(cfg.sekretarisPanitia)}</div>
      </div>
      <div style="text-align:center;padding:20px 10px;background:${t.bgTint};border-radius:12px;border:1px solid ${t.accentSoft};">
        <div style="font-size:10px;color:${t.textMuted};margin-bottom:10px;font-weight:600;">Koordinator Instruktur</div>
        ${getSigHtml(s.instruktur)}
        <div style="font-size:12px;font-weight:800;color:${t.primary};border-top:2px solid ${t.primary};padding-top:8px;">${escapeHtml(cfg.koordinatorInstruktur)}</div>
      </div>
    </div>
    <div style="text-align:center;margin-top:20px;">
      ${qrDataUrl ? `<img src="${qrDataUrl}" alt="QR Verifikasi" referrerpolicy="no-referrer" style="width:130px;height:130px;border:2px solid ${t.accentSoft};border-radius:12px;padding:8px;background:#fff;">` : ''}
      <div style="font-size:10px;color:${t.textMuted};margin-top:8px;font-weight:600;">Scan untuk validasi keaslian &amp; pengesahan dokumen</div>
      <div style="font-size:9px;color:#94a3b8;margin-top:4px;word-break:break-all;">${escapeHtml(shareUrl)}</div>
    </div>`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

// ============================================================
//   MAIN MARKUP GENERATOR — WITH TOC & PAGE MAP
// ============================================================
function buildA4DocumentMarkup(forPrint = false) {
  const cfg = getFormConfig();
  const t = cfg.theme;
  const d = getScopedData();
  const sections = getSelectedSections();
  const shareUrl = getSharePayloadUrl();
  const qr = buildQrDataUrl(shareUrl, 4, 8);

  const approvedPeserta = d.peserta.filter(p => ['approved', 'active'].includes(String(p.status || '').toLowerCase())).length;
  const layak = d.skrining.filter(s => String(s.hasil || '').toLowerCase() === 'layak').length;
  const avgPre = computeAvgScore(d.pretest);
  const avgPost = computeAvgScore(d.posttest);
  const rtlDone = d.rtl.filter(r => ['approved', 'selesai', 'disetujui'].includes(String(r.status || '').toLowerCase())).length;

  // Urutan bab yang dipakai
  const sectionOrder = ['peserta','kader','skrining','absensi','evaluasi','materi_info','rtl','ttd_sertifikat','tim_instruktur','dokumentasi','profil_organisasi'];
  const activeSections = sectionOrder.filter(k => sections.has(k));

  // Total halaman: cover(1) + TOC(1) + ringkasan(1) + activeSections + pengesahan(1)
  const totalPages = 2 + 1 + activeSections.length + 1;

  // Hitung pageMap
  const pageMap = {};
  pageMap['ringkasan'] = 3;
  let p = 3;
  activeSections.forEach(k => { pageMap[k] = ++p; });
  const pengesahanPage = p + 1;
  pageMap['pengesahan'] = pengesahanPage;

  const pages = [];
  pages.push(buildCoverPage(t, cfg, d, qr, forPrint));                                   // 1
  pages.push(buildTocPage(t, cfg, d, sections, pageMap, forPrint, 2, totalPages));       // 2
  pages.push(buildRingkasanPage(t, cfg, d, approvedPeserta, layak, avgPre, avgPost, rtlDone, forPrint, 3, totalPages)); // 3

  if (sections.has('peserta'))          pages.push(buildPesertaPage(t, cfg, d, forPrint, pageMap['peserta'], totalPages));
  if (sections.has('kader'))            pages.push(buildKaderPage(t, cfg, d, forPrint, pageMap['kader'], totalPages));
  if (sections.has('skrining'))         pages.push(buildSkriningPage(t, cfg, d, forPrint, pageMap['skrining'], totalPages));
  if (sections.has('absensi'))          pages.push(buildAbsensiPage(t, cfg, d, forPrint, pageMap['absensi'], totalPages));
  if (sections.has('evaluasi'))         pages.push(buildEvaluasiPage(t, cfg, d, forPrint, pageMap['evaluasi'], totalPages));
  if (sections.has('materi_info'))      pages.push(buildMateriInfoPage(t, cfg, d, forPrint, pageMap['materi_info'], totalPages));
  if (sections.has('rtl'))              pages.push(buildRtlPage(t, cfg, d, forPrint, pageMap['rtl'], totalPages));
  if (sections.has('ttd_sertifikat'))   pages.push(buildTtdSertPage(t, cfg, d, forPrint, pageMap['ttd_sertifikat'], totalPages));
  if (sections.has('tim_instruktur'))   pages.push(buildTimInstrukturPage(t, cfg, d, forPrint, pageMap['tim_instruktur'], totalPages));
  if (sections.has('dokumentasi'))      pages.push(buildDokumentasiPage(t, cfg, d, forPrint, pageMap['dokumentasi'], totalPages));
  if (sections.has('profil_organisasi')) pages.push(buildProfilOrganisasiPage(t, cfg, d, forPrint, pageMap['profil_organisasi'], totalPages));

  pages.push(buildPengesahanPage(t, cfg, d, shareUrl, qr, forPrint, pengesahanPage, totalPages));

  let html = pages.join('');
  if (forPrint) html = html.replace(/page-break-after:always;(?=[^]*$)/, 'page-break-after:auto;');
  return html;
}

function getSelectedSections() {
  const s = new Set();
  document.querySelectorAll('.lpj-sec-cb:checked').forEach(cb => s.add(cb.value));
  return s;
}

// ============================================================
//   RENDER A4 PREVIEW
// ============================================================
function renderA4Preview() {
  const wrapper = getEl('lpjA4PreviewWrapper');
  if (!wrapper) return;
  try {
    wrapper.innerHTML = buildA4DocumentMarkup(false);
  } catch (e) {
    console.error('[LPJ] Preview error:', e);
    wrapper.innerHTML = `<div class="alert alert-danger m-3">Terjadi kesalahan saat menyusun pratinjau: ${escapeHtml(e.message)}</div>`;
  }
}

// ============================================================
//   SIGNATURE PADS
// ============================================================
function initSignaturePads() {
  if (typeof SignaturePad === 'undefined') {
    showToast('Library SignaturePad belum dimuat.', 'warning');
    return;
  }

  const setupPad = (id) => {
    const canvas = getEl(id);
    if (!canvas) return;
    const key = id.replace('canvas', '').toLowerCase();

    if (ctx.state.pads[key] && typeof ctx.state.pads[key].off === 'function') {
      try { ctx.state.pads[key].off(); } catch (e) { /* silent */ }
    }

    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    canvas.width = Math.round(canvas.offsetWidth * ratio);
    canvas.height = Math.round(canvas.offsetHeight * ratio);
    canvas.getContext('2d').scale(ratio, ratio);

    ctx.state.pads[key] = new SignaturePad(canvas, { backgroundColor: 'rgba(255,255,255,0)', penColor: '#0f172a' });
  };

  setupPad('canvasKetua');
  setupPad('canvasSekretaris');
  setupPad('canvasInstruktur');
}

function installRouteReusedListener() {
  if (window.__lpjRouteReusedBound) return;
  window.__lpjRouteReusedBound = true;
  window.addEventListener('route:reused', (e) => {
    if (!ctx.mounted) return;
    const path = e?.detail?.path;
    if (path === '#/admin/laporan-lpj') collectAllAdminData(true).catch(() => {});
  });
}

// ============================================================
//   BIND EVENTS
// ============================================================
function bindEvents() {
  getEl('lpjRefreshBtn')?.addEventListener('click', async () => {
    setBtnLoading(getEl('lpjRefreshBtn'), true);
    try { await collectAllAdminData(true); } finally { setBtnLoading(getEl('lpjRefreshBtn'), false); }
  });

  getEl('lpjRegeneratePreviewBtn')?.addEventListener('click', renderA4Preview);

  getEl('lpjResetConfigBtn')?.addEventListener('click', () => {
    if (confirm('Kembalikan semua pengaturan ke default?')) window.location.reload();
  });

  getEl('lpjToggleAllSectionsBtn')?.addEventListener('click', () => {
    const cbs = document.querySelectorAll('.lpj-sec-cb');
    const allChecked = Array.from(cbs).every(cb => cb.checked);
    cbs.forEach(cb => { cb.checked = !allChecked; });
    const btn = getEl('lpjToggleAllSectionsBtn');
    if (btn) btn.textContent = allChecked ? 'Pilih Semua' : 'Hapus Pilihan';
    renderA4Preview();
  });

  const debouncedRender = debounce(renderA4Preview, 300);
  const liveInputIds = [
    'lpjJudulUtama', 'lpjSubJudul', 'lpjNomorDokumen', 'lpjPeriode',
    'lpjPenyelenggara', 'lpjKetuaPanitia', 'lpjSekretarisPanitia',
    'lpjKoordinatorInstruktur', 'lpjRingkasanEksekutif', 'lpjCoverTheme'
  ];
  liveInputIds.forEach(id => {
    const el = getEl(id);
    if (!el) return;
    el.addEventListener('input', debouncedRender);
    el.addEventListener('change', debouncedRender);
  });

  getEl('lpjLokasiFilter')?.addEventListener('change', () => {
    updateSummaryCards();
    renderA4Preview();
    collectAllAdminData(true).catch(() => {});
  });

  document.querySelectorAll('.lpj-sec-cb').forEach(cb => {
    cb.addEventListener('change', renderA4Preview);
  });

  document.querySelectorAll('[data-clear-sign]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.clearSign;
      const pad = ctx.state.pads[key];
      if (pad && typeof pad.clear === 'function') pad.clear();
    });
  });

  const signModalEl = getEl('lpjSignModal');

  getEl('lpjOpenSignBtn')?.addEventListener('click', () => {
    if (!signModalEl) return;
    try { if (typeof bootstrap !== 'undefined' && bootstrap.Modal) bootstrap.Modal.getOrCreateInstance(signModalEl).show(); } catch (e) { /* silent */ }
  });

  if (signModalEl) {
    signModalEl.addEventListener('shown.bs.modal', () => {
      initSignaturePads();
      const s = ctx.state.signatures;
      ['ketua', 'sekretaris', 'instruktur'].forEach(key => {
        const pad = ctx.state.pads[key];
        if (!pad) return;
        pad.clear();
        if (s[key]) { try { pad.fromDataURL(s[key]); } catch (e) { /* silent */ } }
      });
    });
  }

  getEl('lpjSaveSignBtn')?.addEventListener('click', () => {
    const pads = ctx.state.pads;
    ctx.state.signatures = {
      ketua: (pads.ketua && !pads.ketua.isEmpty()) ? pads.ketua.toDataURL() : null,
      sekretaris: (pads.sekretaris && !pads.sekretaris.isEmpty()) ? pads.sekretaris.toDataURL() : null,
      instruktur: (pads.instruktur && !pads.instruktur.isEmpty()) ? pads.instruktur.toDataURL() : null
    };

    if (signModalEl) { try { bootstrap.Modal.getInstance(signModalEl)?.hide(); } catch (e) { /* silent */ } }
    showToast('Tanda tangan berhasil disimpan.', 'success');
    renderA4Preview();
  });

  getEl('lpjDownloadPdfBtn')?.addEventListener('click', () => {
    try {
      const win = window.open('', '_blank');
      if (!win) { showToast('Popup diblokir. Izinkan popup untuk mencetak PDF.', 'error'); return; }
      const cfg = getFormConfig();
      win.document.write(`<html><head>
        <title>LPJ - ${escapeHtml(cfg.judul)}</title>
        <style>
          @page { size: A4; margin: 0; }
          body { margin: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .lpj-a4-page { page-break-inside: avoid; }
          img { max-width: 100%; }
        </style>
      </head><body>${buildA4DocumentMarkup(true)}</body></html>`);
      win.document.close();

      let printed = false;
      const doPrint = () => { if (printed) return; printed = true; setTimeout(() => { try { win.focus(); win.print(); } catch (e) { /* silent */ } }, 300); };
      win.addEventListener('load', doPrint, { once: true });
      setTimeout(doPrint, 3000);
    } catch (e) { showToast('Gagal membuka jendela cetak: ' + e.message, 'error'); }
  });

  getEl('lpjShareWaBtn')?.addEventListener('click', () => { window.open(buildWhatsAppShareUrl(), '_blank'); });

  getEl('lpjCopyShareLinkBtn')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(getSharePayloadUrl()); showToast('Tautan disalin', 'success'); }
    catch (e) { showToast('Gagal menyalin tautan', 'error'); }
  });

  const qrModalEl = getEl('lpjQrShareModal');

  getEl('lpjOpenQrModalBtn')?.addEventListener('click', () => {
    const url = getSharePayloadUrl();
    const container = getEl('lpjQrCanvasContainer');
    if (container) {
      container.innerHTML = '';
      try { container.appendChild(generateQrCanvasElement(url, { cellSize: 6, margin: 14 })); } catch (e) { /* silent */ }
    }

    const cfg = getFormConfig();
    const titleEl = getEl('lpjQrDocTitle'); if (titleEl) titleEl.textContent = cfg.judul;
    const subEl = getEl('lpjQrDocSub'); if (subEl) subEl.textContent = cfg.subJudul;
    const inputEl = getEl('lpjShareUrlInput'); if (inputEl) inputEl.value = url;

    if (qrModalEl) { try { bootstrap.Modal.getOrCreateInstance(qrModalEl).show(); } catch (e) { /* silent */ } }
  });

  getEl('lpjModalCopyUrlBtn')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(getSharePayloadUrl()); showToast('Tautan disalin', 'success'); }
    catch (e) { /* silent */ }
  });

  getEl('lpjModalShareWaBtn')?.addEventListener('click', () => { window.open(buildWhatsAppShareUrl(), '_blank'); });

  getEl('lpjDownloadQrPngBtn')?.addEventListener('click', () => {
    const canvas = getEl('lpjQrCanvasContainer')?.querySelector('canvas');
    if (!canvas) { showToast('QR belum siap', 'error'); return; }
    try { const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = `QR-LPJ-${Date.now()}.png`; a.click(); }
    catch (e) { showToast('Gagal mengunduh QR', 'error'); }
  });
}

// ============================================================
//   END
// ============================================================