// ============================================================
// VIEW: laporan-lpj.js — v4.0.0 FULL FIX & ALL FIELDS COMPLETE
// ============================================================
// CHANGELOG v4.0.0 (dari v3.1.0):
//   ✅ NEW: Peserta detail pages — SEMUA field form builder dinamis
//   ✅ NEW: File upload (foto, surat_rekomendasi) — thumbnail + status
//   ✅ NEW: Database Alumni section — semua 5 field lengkap
//   ✅ NEW: Pagination otomatis per section (6 peserta/hal, 8 alumni/hal)
//   ✅ NEW: Two-pass page numbering (pageMap akurat)
//   ✅ NEW: renderFieldsGrid — 2 kolom short, full-width long, file thumb
//   ✅ NEW: Signature pads lengkap (init + save + clear + restore)
//   ✅ NEW: QR modal, WA share, copy link, download QR, reset config
//   ✅ NEW: Route reused listener + debounced input re-render
//   ✅ FIX: buildPesertaPages merge header + cards (no wasted page)
//   ✅ FIX: getScopedData include alumni + formStructure
//   ✅ FIX: collectAllAdminData fetch formSettings + alumni
//   ✅ FIX: TOC include detail peserta + alumni
//   ✅ FIX: handleDownloadPdf via window.print() (A4 safe)
//   ✅ KEEP: Semua fitur v3.1.0 (foto detection, cover theme, etc.)
// ============================================================

import * as Api from '../../js/core/api.js';
import * as VH from '../../js/core/view-helpers.js';
import { BASE_PATH } from '../../js/core/config.js';
import { AdminModule } from '../../js/modules/admin.js';

// ============================================================
//   SAFE FALLBACK BINDINGS
// ============================================================
const callApi = typeof Api.callApi === 'function' ? Api.callApi : (() => Promise.resolve({ success: false, data: [] }));
const showToast = typeof Api.showToast === 'function' ? Api.showToast : console.log;
const escapeHtml = typeof Api.escapeHtml === 'function' ? Api.escapeHtml : (s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
const formatDateTimeID = typeof Api.formatDateTimeID === 'function' ? Api.formatDateTimeID : (s => new Date(s).toLocaleString('id-ID'));
const getSkriningQuestions = typeof Api.getSkriningQuestions === 'function' ? Api.getSkriningQuestions : (() => Promise.resolve([]));
const getDefaultFormFields = typeof Api.getDefaultFormFields === 'function' ? Api.getDefaultFormFields : (() => []);

const getEl = typeof VH.getEl === 'function' ? VH.getEl : (id => document.getElementById(id));
const debounce = typeof VH.debounce === 'function' ? VH.debounce : ((fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; });
const setBtnLoading = typeof VH.setBtnLoading === 'function' ? VH.setBtnLoading : ((el, l) => { if (el) el.disabled = !!l; });
const cleanupBootstrapArtifacts = typeof VH.cleanupBootstrapArtifacts === 'function' ? VH.cleanupBootstrapArtifacts : (() => {});
const createViewContext = typeof VH.createViewContext === 'function' ? VH.createViewContext : ((init) => {
  const state = Object.assign({}, init);
  return {
    state, mounted: false,
    on: (el, ev, fn) => { if (el && el.addEventListener) el.addEventListener(ev, fn); },
    getModal: () => null,
    subscribeToData: async () => {},
    cleanup: () => {}
  };
});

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
  penyelenggara: 'Pimpinan Cabang Gerakan Pemuda Ansor Kabupaten Bantul',
  ketuaPanitia: 'Ahmad Sidik',
  sekretarisPanitia: 'Fatolani',
  koordinatorInstruktur: 'Cahyo Galih Saputro'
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

// ============================================================
//   FOTO DETECTION
// ============================================================
function parseDriveIdFromValue(raw) {
  if (!raw) return '';
  if (typeof raw === 'object') {
    if (raw.id) return parseDriveIdFromValue(raw.id);
    if (raw.url) return parseDriveIdFromValue(raw.url);
    if (raw.driveId) return parseDriveIdFromValue(raw.driveId);
    return '';
  }

  const s = String(raw).trim();
  if (!s || s === '-' || s === 'null' || s === 'undefined' || s === 'false' ||
      s === '0' || s === 'N/A' || s === 'n/a' || s === 'NA') return '';

  if (/^(tidak|belum|none|empty|kosong|no\s*photo)/i.test(s)) return '';

  if (s.startsWith('http://') || s.startsWith('https://')) {
    const patterns = [
      /drive\.google\.com\/file\/d\/([^/?#=&]+)/,
      /drive\.google\.com\/open\?id=([^&]+)/,
      /drive\.google\.com\/uc\?[^#]*?id=([^&]+)/,
      /lh3\.googleusercontent\.com\/d\/([^/?#=]+)/,
      /[?&]id=([^&]+)/,
      /\/d\/([^/?#=]+)/,
    ];
    for (const re of patterns) {
      const m = s.match(re);
      if (m) {
        const clean = m[1].trim().replace(/[^a-zA-Z0-9_-]/g, '');
        if (clean.length >= 20) return clean;
      }
    }
    return '';
  }

  if (s.includes(' ') || s.includes('.')) return '';
  const clean = s.replace(/[^a-zA-Z0-9_-]/g, '');
  if (clean.length < 20 || clean.length > 100) return '';
  if (!/[a-zA-Z]/.test(clean)) return '';
  if (!/[0-9_-]/.test(clean)) return '';
  return clean;
}

function extractCleanDriveId(item) {
  if (!item || typeof item !== 'object') return '';

  const lowerMap = {};
  Object.keys(item).forEach(k => {
    const lk = k.toLowerCase().trim();
    if (!(lk in lowerMap) || !lowerMap[lk]) lowerMap[lk] = item[k];
  });

  const priorityKeys = [
    'foto_driveid', 'foto_drive_id', 'fotodriveid', 'fotodrive_id',
    'drive_id', 'driveid', 'file_id', 'fileid',
    'foto_peserta_driveid', 'foto_kader_driveid', 'foto_instruktur_driveid'
  ];

  const mixedKeys = [
    'foto', 'foto_peserta', 'foto_profil', 'foto_kader', 'foto_instruktur',
    'fotopeserta', 'fotoprofil', 'fotokader', 'fotoinstruktur',
    'foto_url', 'fotourl', 'pas_foto', 'pasfoto', 'pas_photo', 'pasphoto',
    'photo', 'photo_url', 'photourl', 'profile_photo', 'profilephoto',
    'avatar', 'avatar_url', 'avatarurl',
    'gambar', 'image', 'image_url', 'imageurl', 'img',
    'thumbnail', 'thumb', 'picture',
    'file_url', 'fileurl', 'file'
  ];

  for (const key of [...priorityKeys, ...mixedKeys]) {
    const raw = lowerMap[key];
    if (!raw) continue;
    const result = parseDriveIdFromValue(raw);
    if (result) return result;
  }

  const scanPattern = /(foto|photo|image|drive|gambar|file|avatar|thumbnail|picture|img)/i;
  for (const lk of Object.keys(lowerMap)) {
    if (!scanPattern.test(lk)) continue;
    if (/instruktur|kegiatan|dokumentasi|sertifikat|surat|kartu|logo|template|background|certificate/i.test(lk)) continue;
    if (/(status|verified|valid|checked|count|jumlah|ada|is_|has_)/i.test(lk)) continue;
    const result = parseDriveIdFromValue(lowerMap[lk]);
    if (result) return result;
  }

  for (const nested of ['user', 'profile', 'peserta', 'instruktur', 'kader']) {
    const nv = item[nested];
    if (nv && typeof nv === 'object') {
      const r = extractCleanDriveId(nv);
      if (r) return r;
    }
  }
  return '';
}

function getFotoCandidates(item) {
  const id = extractCleanDriveId(item);
  if (!id) {
    const urlFallback = getFotoUrlDirect(item);
    return urlFallback ? [urlFallback] : [];
  }
  return [
    `https://drive.google.com/thumbnail?id=${id}&sz=w400`,
    `https://lh3.googleusercontent.com/d/${id}=w400`,
    `https://drive.google.com/uc?export=view&id=${id}`
  ];
}

function getFotoUrlDirect(item) {
  if (!item || typeof item !== 'object') return '';
  const lowerMap = {};
  Object.keys(item).forEach(k => lowerMap[k.toLowerCase().trim()] = item[k]);

  const urlKeys = ['foto', 'foto_url', 'fotourl', 'foto_peserta', 'foto_profil',
                   'photo', 'photo_url', 'photourl', 'image_url', 'imageurl',
                   'avatar', 'avatar_url', 'avatarurl', 'gambar', 'img', 'image', 'url'];
  for (const k of urlKeys) {
    const raw = lowerMap[k];
    if (!raw || typeof raw !== 'string') continue;
    const s = raw.trim();
    if (!s) continue;
    if (s.startsWith('data:image/')) return s;
    if (s.startsWith('http://') || s.startsWith('https://')) {
      if (/\.(pdf|doc|docx|xls|xlsx|zip)$/i.test(s)) continue;
      return s;
    }
  }
  return '';
}

function getFotoUrl(item) {
  if (!item || typeof item !== 'object') return '';
  const candidates = getFotoCandidates(item);
  return candidates.length > 0 ? candidates[0] : '';
}

// ============================================================
//   NAME / STATUS / JABATAN
// ============================================================
function getNamaLengkap(item) {
  if (!item) return '-';
  const direct = String(
    item.nama_lengkap || item.nama || item.name || item.full_name ||
    item.peserta_nama || item.nama_peserta || item.username || ''
  ).trim();
  if (direct && direct !== '-' && direct !== 'undefined' && direct !== 'null') return direct;

  try {
    const data = parseDataJson(item);
    if (data && Object.keys(data).length) {
      const priority = [
        'nama lengkap', 'nama_lengkap', 'Nama Lengkap', 'Nama_Lengkap', 'NAMA LENGKAP',
        'nama', 'Nama', 'NAMA', 'full name', 'fullname', 'Full Name', 'FullName'
      ];
      for (const pk of priority) {
        if (data[pk] && String(data[pk]).trim()) {
          const v = String(data[pk]).trim();
          if (v !== '-' && v !== 'undefined' && v !== 'null') return v;
        }
      }
      for (const k of Object.keys(data)) {
        const lower = k.toLowerCase();
        if (!lower.includes('nama')) continue;
        if (/nama.*(kegiatan|organisasi|lembaga|angkatan|sesi|file|dokumen|pelatihan|instruktur|pc|pac|ranting)/i.test(lower)) continue;
        const v = data[k];
        if (v && String(v).trim()) {
          const sv = String(v).trim();
          if (sv !== '-' && sv !== 'undefined' && sv !== 'null') return sv;
        }
      }
    }
  } catch (e) { /* silent */ }
  return '-';
}

function getStatusItem(item, fallback = '-') {
  if (!item) return fallback;
  const fields = [
    'status_peserta', 'statusPeserta', 'status_kelulusan', 'statusKelulusan',
    'status_verifikasi', 'statusVerifikasi', 'status_approval', 'statusApproval', 'approval_status',
    'status_kader', 'statusKader',
    'hasil_skrining', 'hasilSkrining', 'hasil_seleksi', 'hasilSeleksi', 'hasil',
    'status_rtl', 'statusRtl',
    'status_sertifikat', 'statusSertifikat', 'status_terbit', 'statusTerbit',
    'status_ttd', 'statusTtd',
    'status', 'keterangan', 'state', 'stage', 'tahap', 'verified', 'is_verified'
  ];
  for (const f of fields) {
    const v = item[f];
    if (v === undefined || v === null) continue;
    if (typeof v === 'boolean') { if (v) return 'Terverifikasi'; continue; }
    if (typeof v === 'object') {
      const nested = v.label || v.text || v.value || v.nama || v.status || '';
      if (nested && String(nested).trim()) {
        const sn = String(nested).trim();
        if (sn !== '-' && sn !== 'undefined' && sn !== 'null') return sn;
      }
      continue;
    }
    const sv = String(v).trim();
    if (sv && sv !== 'undefined' && sv !== 'null' && sv !== '-' && sv !== 'false') return sv;
  }
  return fallback;
}

function getJabatanKader(item) {
  if (!item) return '-';
  const v = String(
    item.jabatan || item.jabatan_kader || item.jabatanKader ||
    item.jabatan_struktural || item.jabatanStruktural ||
    item.posisi || item.role || item.peran || ''
  ).trim();
  return v && v !== 'undefined' && v !== 'null' ? v : '-';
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

// ============================================================
//   DYNAMIC FIELD EXTRACTION — v4.0.0
// ============================================================
const CORE_FIELD_MAP = [
  { id: 'nama_lengkap',          label: 'Nama Lengkap' },
  { id: 'email',                 label: 'Email' },
  { id: 'no_hp',                 label: 'No HP' },
  { id: 'utusan',                label: 'Utusan' },
  { id: 'lokasi_pkd',            label: 'Lokasi PKD' },
  { id: 'tempat_tgl_lahir',      label: 'Tempat / Tgl Lahir' },
  { id: 'pekerjaan',             label: 'Pekerjaan' },
  { id: 'pendidikan_terakhir',   label: 'Pendidikan Terakhir' },
  { id: 'alamat',                label: 'Alamat', isLong: true },
  { id: 'pengalaman_organisasi', label: 'Pengalaman Organisasi', isLong: true },
  { id: 'status',                label: 'Status' },
  { id: 'alumni_at',             label: 'Tanggal Alumni' }
];

function getDynamicFieldsForPeserta(peserta, formStructure) {
  if (!peserta) return [];
  const fields = [];
  const seen = new Set();

  const push = (id, label, val, isLong, isFile) => {
    if (seen.has(id) || val === undefined || val === null) return;
    const sv = String(val).trim();
    if (!sv || sv === '-' || sv === 'undefined' || sv === 'null' || sv === 'false') return;
    seen.add(id);
    fields.push({ id, label, value: sv, isLong: !!isLong, isFile: !!isFile });
  };

  CORE_FIELD_MAP.forEach(({ id, label, isLong }) => push(id, label, peserta[id], isLong, false));

  (formStructure || []).forEach(f => {
    if (!f || !f.id || seen.has(f.id)) return;
    if (CORE_FIELD_MAP.some(c => c.id === f.id)) return;
    const isFile = f.type === 'file' || f.id === 'foto' || f.id === 'surat_rekomendasi';
    const isLong = f.type === 'textarea';
    push(f.id, f.label || f.id, peserta[f.id], isLong, isFile);
  });

  const data = parseDataJson(peserta);
  Object.keys(data).forEach(k => {
    if (seen.has(k) || /^(nama|nama_lengkap)$/i.test(k)) return;
    const isLong = typeof data[k] === 'string' && data[k].length > 80;
    push(k, k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), data[k], isLong, false);
  });

  return fields;
}

function renderFieldsGrid(fields, t) {
  if (!fields || !fields.length) return '';
  const short = fields.filter(f => !f.isLong && !f.isFile);
  const long  = fields.filter(f => f.isLong && !f.isFile);
  const files = fields.filter(f => f.isFile);

  let html = '';
  if (short.length) {
    html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:0 12px;">';
    short.forEach(f => {
      html += `<div style="padding:2px 0;border-bottom:1px dashed #e2e8f0;break-inside:avoid;">
        <div style="font-size:7px;font-weight:800;color:${t.textMuted};text-transform:uppercase;letter-spacing:0.03em;">${escapeHtml(f.label)}</div>
        <div style="font-size:8.5px;color:${t.textMain};line-height:1.3;word-break:break-word;">${escapeHtml(f.value.length > 100 ? f.value.slice(0, 100) + '…' : f.value)}</div>
      </div>`;
    });
    html += '</div>';
  }

  long.forEach(f => {
    html += `<div style="margin-top:5px;padding:4px 7px;background:${t.bgTint};border-radius:5px;border-left:2px solid ${t.accent};break-inside:avoid;">
      <div style="font-size:7px;font-weight:800;color:${t.textMuted};text-transform:uppercase;">${escapeHtml(f.label)}</div>
      <div style="font-size:8.5px;color:${t.textMain};line-height:1.4;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;">${escapeHtml(f.value)}</div>
    </div>`;
  });

  files.forEach(f => {
    const driveId = parseDriveIdFromValue(f.value);
    const thumb = driveId ? `https://drive.google.com/thumbnail?id=${driveId}&sz=w200` : '';
    html += `<div style="margin-top:4px;display:flex;align-items:center;gap:6px;padding:3px 6px;background:#f8fafc;border-radius:5px;border:1px solid #e2e8f0;break-inside:avoid;">
      <div style="width:28px;height:28px;border-radius:5px;overflow:hidden;background:${t.bgTint};flex-shrink:0;display:flex;align-items:center;justify-content:center;">
        ${thumb ? `<img src="${thumb}" alt="${escapeHtml(f.label)}" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;" onerror="this.style.display='none';this.parentElement.textContent='📎';">` : '<span style="font-size:12px;">📎</span>'}
      </div>
      <div style="flex:1;min-width:0;">
        <div style="font-size:7px;font-weight:800;color:${t.textMuted};text-transform:uppercase;">${escapeHtml(f.label)}</div>
        <div style="font-size:8.5px;color:${t.primary};font-weight:700;">✓ Terlampir</div>
      </div>
    </div>`;
  });

  return html;
}

// ============================================================
//   SKRINING HELPERS
// ============================================================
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
      alumni: [],
      formStructure: [],
      profilOrganisasi: null
    },
    galleryCache: {},
    signatures: { ketua: null, sekretaris: null, instruktur: null },
    pads: { ketua: null, sekretaris: null, instruktur: null }
  },
  {
    watchTypes: ['all', 'multiple', 'manual-refresh', 'peserta', 'angkatan', 'kader', 'sesi', 'absensi', 'skrining', 'pretest', 'posttest', 'materi', 'informasi', 'asset', 'dokumentasi', 'ttd', 'rtl', 'sertifikat', 'timInstruktur', 'alumni'],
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
  installGlobalPhotoFallback();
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

function installRouteReusedListener() {
  ctx.on(window, 'route:reused', (e) => {
    if (!e?.detail?.path) return;
    if (e.detail.path === '#/admin/laporan-lpj') {
      collectAllAdminData(true).catch(() => {});
    }
  });
}

function installGlobalPhotoFallback() {
  if (window.__lpjFotoFallback) return;
  window.__lpjFotoFallback = function (img) {
    try {
      let candidates = [];
      try { candidates = JSON.parse(img.dataset.fotoCandidates || '[]'); } catch (e) { candidates = []; }
      const idx = parseInt(img.dataset.fotoIdx || '0', 10) + 1;
      if (idx < candidates.length) {
        img.dataset.fotoIdx = String(idx);
        img.src = candidates[idx];
      } else {
        img.style.display = 'none';
        if (img.nextElementSibling) img.nextElementSibling.style.display = 'flex';
      }
    } catch (e) { /* silent */ }
  };
}

function stripCrossoriginFromAllA4Images() {
  document.querySelectorAll('#lpjA4PreviewWrapper img').forEach(img => {
    if (img.hasAttribute('crossorigin')) {
      img.removeAttribute('crossorigin');
      const src = img.src;
      img.src = '';
      img.src = src;
    }
  });
}
window.__lpjStripCrossorigin = stripCrossoriginFromAllA4Images;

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

async function loadProfilOrganisasi() {
  try {
    const info = safeCallMethod(AdminModule, 'getInformasiList');
    if (info && info.length) {
      const profil = info.find(i => String(i.kategori || i.jenis || '').toLowerCase().includes('profil') || String(i.judul || i.nama || '').toLowerCase().includes('tentang'));
      if (profil) {
        return {
          judul: profil.judul || profil.nama || 'Tentang Kami',
          isi: profil.isi || profil.konten || profil.deskripsi || profil.keterangan || '',
          visi: profil.visi || '',
          misi: profil.misi || ''
        };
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
    ds.alumni = safeCallMethod(AdminModule, 'getAlumniList');
    ds.timInstruktur = safeCallMethod(AdminModule, 'getTimInstrukturList') || safeCallMethod(AdminModule, 'getTimInstruktur') || [];
    ds.dokumentasi = safeCallMethod(AdminModule, 'getDokumentasiList') || safeCallMethod(AdminModule, 'getGaleriList') || safeCallMethod(AdminModule, 'getAlbumList') || [];

    // Form structure
    try {
      const fsRes = await callApi('getFormSettings', {}, 'GET');
      let raw = (fsRes && fsRes.data) ? fsRes.data : null;
      if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = null; } }
      if (Array.isArray(raw) && raw.length > 0 && Array.isArray(raw[0])) {
        ds.formStructure = raw.find(cfg => Array.isArray(cfg) && cfg.find(f => f.id === 'surat_rekomendasi')) || raw[0];
      } else if (Array.isArray(raw) && raw.length > 0) {
        ds.formStructure = raw;
      } else {
        ds.formStructure = getDefaultFormFields();
      }
    } catch (e) { ds.formStructure = getDefaultFormFields(); }

    const tasks = [];
    const addTask = (condition, fn) => { if (condition) tasks.push(fn().catch(() => {})); };
    addTask(!ds.angkatan.length, () => callApi('getAngkatanPKD', {}, 'GET').then(r => ds.angkatan = normalizeArray(r)));
    addTask(!ds.kader.length, () => callApi('getAllKader', {}, 'GET').then(r => ds.kader = normalizeArray(r)));
    addTask(!ds.absensi.length, () => callApi('getAllAttendance', {}, 'GET').then(r => ds.absensi = normalizeArray(r)));
    addTask(!ds.rtl.length, () => callApi('getRTLList', {}, 'GET').then(r => ds.rtl = normalizeArray(r)));
    addTask(!ds.sertifikat.length, () => callApi('getUploadedCertificates', {}, 'GET').then(r => ds.sertifikat = normalizeArray(r)));
    addTask(!ds.peserta.length, () => callApi('getAllPeserta', {}, 'GET').then(r => ds.peserta = normalizeArray(r)));
    addTask(!ds.alumni.length, () => callApi('getAllAlumni', {}, 'GET').then(r => ds.alumni = normalizeArray(r)));
    addTask(!ds.timInstruktur.length, () => callApi('getTimInstrukturList', {}, 'GET').then(r => { if (r && r.success) ds.timInstruktur = normalizeArray(r); }));
    addTask(!ds.timInstruktur.length, () => callApi('getTimInstruktur', {}, 'GET').then(r => { if (r && r.success) ds.timInstruktur = normalizeArray(r); }));
    addTask(!ds.dokumentasi.length, () => callApi('getDokumentasiList', {}, 'GET').then(r => { if (r && r.success) ds.dokumentasi = normalizeArray(r); }));
    addTask(!ds.dokumentasi.length, () => callApi('getAllAsset', {}, 'GET').then(r => {
      if (r && r.success) {
        const all = normalizeArray(r);
        ds.asset = all;
        const docs = all.filter(isDokumentasi);
        if (docs.length) ds.dokumentasi = docs;
      }
    }));
    addTask(!ds.skriningQuestions.length, () => getSkriningQuestions().then(q => {
      ds.skriningQuestions = Array.isArray(q) ? q : (q && Array.isArray(q.data) ? q.data : []);
    }));

    if (tasks.length > 0) await Promise.allSettled(tasks);

    try { ds.profilOrganisasi = await loadProfilOrganisasi(); } catch (e) { ds.profilOrganisasi = { ...DEFAULT_PROFIL_ORGANISASI }; }

    // Fetch angkatan galleries
    try {
      const lokasiFilter = (getEl('lpjLokasiFilter')?.value || '').trim().toLowerCase();
      const candidates = (ds.angkatan || []).filter(a => {
        if (!a || a.id == null) return false;
        if (!lokasiFilter) return true;
        return String(a.nama || a.nama_angkatan || '').toLowerCase().trim() === lokasiFilter;
      }).slice(0, 20);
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
            ds.dokumentasi.push({
              ...img,
              angkatan_id: angkatan.id,
              angkatan_nama: namaAngkatan || `Angkatan #${angkatan.id}`,
              keterangan: String(img.caption || img.keterangan || `Dokumentasi ${namaAngkatan || 'Kegiatan'}`).trim(),
              kategori: 'dokumentasi',
              source: 'angkatan'
            });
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

    populateLokasiFilter();
    updateSummaryCards();
    renderA4Preview();
    setCacheStatus('Live');
  } catch (err) {
    setCacheStatus('Error');
    showToast('Gagal memuat data LPJ: ' + err.message, 'error');
  }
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

function populateLokasiFilter() {
  const sel = getEl('lpjLokasiFilter'); if (!sel) return;
  const current = sel.value; const set = new Set();
  (ctx.state.dataset.angkatan || []).forEach(a => { const nm = String(a.nama || a.nama_angkatan || '').trim(); if (nm) set.add(nm); });
  (ctx.state.dataset.peserta || []).forEach(p => { const loc = getPesertaLokasi(p); if (loc) set.add(loc); });
  const sorted = Array.from(set).sort();
  sel.innerHTML = '<option value="">Semua Angkatan / Lokasi PKD (Kompilasi Penuh)</option>' +
    sorted.map(l => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('');
  if (sorted.includes(current)) sel.value = current;
}

function getScopedData() {
  const lokasi = (getEl('lpjLokasiFilter')?.value || '').trim().toLowerCase();
  const ds = ctx.state.dataset;
  if (!lokasi) return {
    lokasiLabel: 'Semua Angkatan / Lokasi PKD',
    ...ds
  };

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
    alumni: (ds.alumni || []).filter(match),
    formStructure: ds.formStructure || [],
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
    ketuaPanitia: getEl('lpjKetuaPanitia')?.value.trim() || DEFAULT_CONFIG.ketuaPanitia,
    sekretarisPanitia: getEl('lpjSekretarisPanitia')?.value.trim() || DEFAULT_CONFIG.sekretarisPanitia,
    koordinatorInstruktur: getEl('lpjKoordinatorInstruktur')?.value.trim() || DEFAULT_CONFIG.koordinatorInstruktur,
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
//   COVER PAGE
// ============================================================
function buildCoverPage(t, cfg, d, qrDataUrl, forPrint) {
  const printStyle = forPrint ? '' : 'box-shadow:0 12px 32px rgba(15,23,42,0.14);border-radius:6px;overflow:hidden;margin-bottom:24px;';
  const breakRule = forPrint ? 'page-break-after:always;' : '';
  const dateStr = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

  return `<div class="lpj-a4-page lpj-cover-page" style="background:#ffffff;color:#0f172a;font-family:'Segoe UI',Inter,Arial,sans-serif;min-height:1122px;position:relative;display:flex;flex-direction:column;${printStyle}${breakRule}">
    <div style="height:16px;background:linear-gradient(90deg, ${t.primary} 0%, ${t.secondary} 50%, ${t.accent} 100%); width:100%;"></div>
    <div style="position:absolute;top:16px;right:0;width:320px;height:380px;background:${t.bgTint};border-bottom-left-radius:160px;z-index:0;opacity:0.6;"></div>
    <div style="position:absolute;bottom:0;left:0;width:250px;height:250px;background:${t.bgTint};border-top-right-radius:180px;z-index:0;opacity:0.4;"></div>
    <div style="position:absolute;top:16px;left:56px;width:4px;height:140px;background:${t.accent};z-index:1;"></div>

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
//   TOC PAGE
// ============================================================
function buildTocPage(t, cfg, d, sections, pageMap, forPrint, pageNum, totalPages) {
  const tocItems = [
    { key: 'ringkasan',         num: 'i',  title: 'Ringkasan Eksekutif' },
    { key: 'peserta',           num: '1',  title: 'Peserta & Angkatan PKD' },
    { key: 'peserta_detail',    num: '1b', title: 'Detail Lengkap Peserta (Semua Field)' },
    { key: 'kader',             num: '2',  title: 'Database Kader' },
    { key: 'skrining',          num: '3',  title: 'Hasil Skrining' },
    { key: 'absensi',           num: '4',  title: 'Sesi & Rekap Absensi' },
    { key: 'evaluasi',          num: '5',  title: 'Evaluasi Pre-Test & Post-Test' },
    { key: 'materi_info',       num: '6',  title: 'Materi, Informasi & Aset Digital' },
    { key: 'rtl',               num: '7',  title: 'Rencana Tindak Lanjut (RTL) & Penugasan' },
    { key: 'ttd_sertifikat',    num: '8',  title: 'Tanda Tangan & Sertifikat Digital' },
    { key: 'tim_instruktur',    num: '9',  title: 'Susunan Tim Instruktur' },
    { key: 'dokumentasi',       num: '10', title: 'Foto Dokumentasi Kegiatan' },
    { key: 'profil_organisasi', num: '11', title: 'Profil Organisasi & Tentang Kami' },
    { key: 'alumni',            num: '12', title: 'Database Alumni' },
    { key: 'pengesahan',        num: '✓',  title: 'Lembar Pengesahan' }
  ];

  const rows = tocItems
    .filter(item => {
      if (item.key === 'ringkasan' || item.key === 'pengesahan') return true;
      if (item.key === 'peserta_detail') return sections.has('peserta');
      return sections.has(item.key);
    })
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
      <strong style="color:${t.primary};">Catatan:</strong> Bab yang tidak dicentang pada panel konfigurasi tidak akan muncul di dokumen ini.
    </div>`;

  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

// ============================================================
//   RINGKASAN PAGE
// ============================================================
function buildRingkasanPage(t, cfg, d, approvedPeserta, layak, avgPre, avgPost, rtlDone, forPrint, pageNum, totalPages) {
  const inner = `
    ${sectionHeader('i', 'Ringkasan Eksekutif', t)}
    <p style="font-size:12px;line-height:1.8;color:${t.textMain};text-align:justify;margin:0 0 24px;">${escapeHtml(cfg.ringkasan)}</p>
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;">
      ${[
        ['Peserta Terdaftar (Approved)', `${approvedPeserta} / ${d.peserta.length}`],
        ['Hasil Skrining Layak',         `${layak} / ${d.skrining.length}`],
        ['Rata-rata Pre-Test',            avgPre],
        ['Rata-rata Post-Test',           avgPost],
        ['RTL Diselesaikan',             `${rtlDone} / ${d.rtl.length}`],
        ['Total Alumni',                  String((d.alumni || []).length)]
      ].map(([k, v]) => `<div style="padding:16px;background:${t.bgTint};border-left:4px solid ${t.accent};border-radius:8px;">
        <div style="font-size:10px;text-transform:uppercase;color:${t.textMuted};font-weight:700;">${escapeHtml(k)}</div>
        <div style="font-size:20px;font-weight:800;color:${t.primary};margin-top:4px;">${escapeHtml(String(v))}</div>
      </div>`).join('')}
    </div>`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

// ============================================================
//   PESERTA PAGES — header + detail cards, 6/page
// ============================================================
function buildPesertaPages(t, cfg, d, forPrint, startPageNum, totalDocPages) {
  const all = [...d.peserta].sort((a, b) => {
    const aHas = getFotoCandidates(a).length > 0;
    const bHas = getFotoCandidates(b).length > 0;
    if (aHas !== bHas) return aHas ? -1 : 1;
    return (parseInt(b.id) || 0) - (parseInt(a.id) || 0);
  });

  const PER_PAGE = 6;
  const totalPg = Math.max(1, Math.ceil(all.length / PER_PAGE));
  const pages = [];

  const withFotoCount = all.filter(p => getFotoCandidates(p).length > 0).length;

  for (let p = 0; p < totalPg; p++) {
    const slice = all.slice(p * PER_PAGE, (p + 1) * PER_PAGE);
    const pageNum = startPageNum + p;
    const isFirst = p === 0;

    const header = isFirst ? `
      ${sectionHeader('1', 'Peserta & Angkatan PKD', t)}
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:14px;">
        <div style="padding:12px;background:${t.bgTint};border-radius:10px;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Total Peserta</div>
          <div style="font-size:22px;font-weight:800;color:${t.primary};">${all.length}</div>
        </div>
        <div style="padding:12px;background:#dcfce7;border-radius:10px;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#166534;">Dengan Foto</div>
          <div style="font-size:22px;font-weight:800;color:#047857;">${withFotoCount}</div>
        </div>
        <div style="padding:12px;background:#fef3c7;border-radius:10px;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#92400e;">Tanpa Foto</div>
          <div style="font-size:22px;font-weight:800;color:#b45309;">${all.length - withFotoCount}</div>
        </div>
      </div>
      <div style="font-size:10px;color:${t.textMuted};margin-bottom:8px;font-weight:700;text-transform:uppercase;">Detail Lengkap (${p + 1}/${totalPg})</div>
    ` : `<div style="font-size:11px;font-weight:800;color:${t.primary};margin-bottom:10px;padding-bottom:6px;border-bottom:2px solid ${t.accentSoft};">Detail Peserta (Lanjutan ${p + 1}/${totalPg})</div>`;

    const cards = slice.map((peserta, i) => {
      const idx = p * PER_PAGE + i + 1;
      const nama = getNamaLengkap(peserta);
      const lokasi = getPesertaLokasi(peserta) || '-';
      const status = getStatusItem(peserta, '—');
      const candidates = getFotoCandidates(peserta);
      const fields = getDynamicFieldsForPeserta(peserta, d.formStructure);

      const fotoHtml = candidates.length > 0
        ? `<img src="${escapeHtml(candidates[0])}" alt="${escapeHtml(nama)}"
                data-foto-candidates="${escapeHtml(JSON.stringify(candidates))}" data-foto-idx="0"
                referrerpolicy="no-referrer"
                style="width:50px;height:50px;border-radius:7px;object-fit:cover;border:2px solid ${t.accentSoft};flex-shrink:0;"
                onerror="if(window.__lpjFotoFallback){window.__lpjFotoFallback(this);}else{this.style.display='none';}">`
        : `<div style="width:50px;height:50px;border-radius:7px;background:${t.bgTint};border:2px solid ${t.accentSoft};display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;color:${t.primary};flex-shrink:0;">${getInitials(nama)}</div>`;

      return `<div style="background:#fff;border:1px solid #e2e8f0;border-radius:9px;padding:8px 10px;margin-bottom:7px;break-inside:avoid;page-break-inside:avoid;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:5px;padding-bottom:5px;border-bottom:2px solid ${t.accentSoft};">
          <div style="width:20px;height:20px;border-radius:50%;background:${t.primary};color:#fff;display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:800;flex-shrink:0;">${idx}</div>
          ${fotoHtml}
          <div style="flex:1;min-width:0;">
            <div style="font-size:11px;font-weight:800;color:${t.primary};line-height:1.2;">${escapeHtml(nama)}</div>
            <div style="font-size:8px;color:${t.textMuted};margin-top:1px;">#${escapeHtml(String(peserta.id || '-'))} · ${escapeHtml(lokasi)}</div>
          </div>
          <span style="padding:2px 8px;border-radius:999px;background:${t.bgTint};color:${t.primary};font-size:7.5px;font-weight:800;white-space:nowrap;border:1px solid ${t.accentSoft};">${escapeHtml(status)}</span>
        </div>
        ${renderFieldsGrid(fields, t)}
      </div>`;
    }).join('');

    const inner = header + (all.length ? cards : `<div style="padding:24px;text-align:center;color:#94a3b8;font-style:italic;font-size:11px;border:1px dashed #cbd5e1;border-radius:8px;">Belum ada data peserta.</div>`);
    pages.push(pageShell(inner, t, pageNum, totalDocPages, cfg.judul, forPrint));
  }

  return pages;
}

// ============================================================
//   ALUMNI PAGES — semua 5 field, 8/page
// ============================================================
function buildAlumniPages(t, cfg, d, forPrint, startPageNum, totalDocPages) {
  const all = [...(d.alumni || [])].sort((a, b) => {
    const ta = a.alumni_at ? new Date(a.alumni_at).getTime() : 0;
    const tb = b.alumni_at ? new Date(b.alumni_at).getTime() : 0;
    return tb - ta;
  });

  const PER_PAGE = 8;
  const totalPg = Math.max(1, Math.ceil(all.length / PER_PAGE));
  const pages = [];

  for (let p = 0; p < totalPg; p++) {
    const slice = all.slice(p * PER_PAGE, (p + 1) * PER_PAGE);
    const pageNum = startPageNum + p;
    const isFirst = p === 0;

    const header = isFirst
      ? `${sectionHeader('12', 'Database Alumni', t)}
         <div style="font-size:10px;color:${t.textMuted};margin-bottom:10px;">Total ${all.length} alumni. Menampilkan halaman ${p + 1}/${totalPg}.</div>`
      : `<div style="font-size:11px;font-weight:800;color:${t.primary};margin-bottom:10px;padding-bottom:6px;border-bottom:2px solid ${t.accentSoft};">Database Alumni (Lanjutan ${p + 1}/${totalPg})</div>`;

    const cards = slice.map((a, i) => {
      const idx = p * PER_PAGE + i + 1;
      const nama = getNamaLengkap(a);
      const tglAlumni = a.alumni_at ? String(a.alumni_at).substring(0, 10) : '-';

      const field = (label, val, isLong) => {
        const txt = String(val || '-').trim();
        const display = txt.length > (isLong ? 150 : 60) ? txt.slice(0, isLong ? 150 : 60) + '…' : txt;
        return `<div style="${isLong ? 'grid-column:1/-1;' : ''}font-size:8.5px;color:${t.textMain};padding:1px 0;line-height:1.3;">
          <span style="color:${t.textMuted};font-weight:700;font-size:7px;text-transform:uppercase;letter-spacing:0.02em;">${escapeHtml(label)}:</span>
          <span>${escapeHtml(display)}</span>
        </div>`;
      };

      return `<div style="background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:7px 9px;margin-bottom:6px;break-inside:avoid;page-break-inside:avoid;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;padding-bottom:4px;border-bottom:1px solid ${t.accentSoft};">
          <div style="font-size:10px;font-weight:800;color:${t.primary};">${idx}. ${escapeHtml(nama)}</div>
          <div style="font-size:7.5px;color:${t.textMuted};background:${t.bgTint};padding:1px 6px;border-radius:6px;white-space:nowrap;">Alumni: ${escapeHtml(tglAlumni)}</div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:1px 12px;">
          ${field('Email', a.email)}
          ${field('No HP', a.no_hp)}
          ${field('Tempat / Tgl Lahir', a.tempat_tgl_lahir)}
          ${field('Pekerjaan', a.pekerjaan)}
          ${field('Pendidikan Terakhir', a.pendidikan_terakhir)}
          ${field('Utusan', a.utusan)}
          ${field('Alamat', a.alamat, true)}
          ${field('Pengalaman Organisasi', a.pengalaman_organisasi, true)}
        </div>
      </div>`;
    }).join('');

    const inner = header + (all.length ? cards : `<div style="padding:24px;text-align:center;color:#94a3b8;font-style:italic;font-size:11px;border:1px dashed #cbd5e1;border-radius:8px;">Belum ada data alumni.</div>`);
    pages.push(pageShell(inner, t, pageNum, totalDocPages, cfg.judul, forPrint));
  }

  return pages;
}

// ============================================================
//   KADER PAGE
// ============================================================
function buildKaderPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const rows = d.kader.slice(0, 50).map((k, i) => [
    i + 1,
    escapeHtml(getNamaLengkap(k)),
    escapeHtml(getJabatanKader(k)),
    escapeHtml(getStatusItem(k))
  ]);
  const inner = `${sectionHeader('2', 'Database Kader', t)}
    <p style="font-size:11px;color:${t.textMuted};margin:0 0 14px;">Total ${d.kader.length} kader.</p>
    ${tableBlock(['No', 'Nama', 'Jabatan', 'Status'], rows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

// ============================================================
//   SKRINING PAGE
// ============================================================
function buildSkriningPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const list = d.skrining || [];
  const questions = getSkriningQuestionList(d);

  const layak = list.filter(s => getStatusItem(s, '').toLowerCase() === 'layak').length;
  const tidakLayak = list.filter(s => getStatusItem(s, '').toLowerCase() === 'tidak layak').length;
  const perluLanjut = list.filter(s => getStatusItem(s, '').toLowerCase().includes('lanjut')).length;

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
          if (lower.includes('nama')) {
            const nm = getNamaLengkap(s);
            val = (nm && nm !== '-') ? nm : '';
          } else if (lower.includes('alamat')) {
            val = s.alamat || s.asal || s.kota || s.domisili || '';
          } else if (lower.includes('tanggal')) {
            val = s.timestamp || s.tanggal || s.created_at || '';
          }
        }
        const displayVal = val.trim() ? escapeHtml(val) : '<span style="color:#cbd5e1;">—</span>';
        return `<div style="display:flex;flex-direction:column;padding:8px 0;border-bottom:1px dashed #e2e8f0;break-inside:avoid;">
          <div style="font-size:8.5px;font-weight:700;color:${t.textMuted};text-transform:uppercase;letter-spacing:0.02em;margin-bottom:2px;">${escapeHtml(key)}</div>
          <div style="font-size:10px;color:${t.textMain};line-height:1.4;">${displayVal}</div>
        </div>`;
      }).join('');

      const statusText = getStatusItem(s, 'Belum');
      const h = statusText.toLowerCase();
      let badgeColor = '#64748b';
      let badgeBg = '#f1f5f9';
      if (h === 'layak') { badgeColor = '#15803d'; badgeBg = '#dcfce7'; }
      else if (h === 'tidak layak') { badgeColor = '#b91c1c'; badgeBg = '#fee2e2'; }
      else if (h.includes('lanjut')) { badgeColor = '#b45309'; badgeBg = '#fef3c7'; }

      const tglRaw = s.timestamp || s.tanggal || s.created_at || s.createdAt || '';
      const tglStr = tglRaw ? String(tglRaw).substring(0, 10) : '';

      return `<div style="background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin-bottom:12px;break-inside:avoid;page-break-inside:avoid;box-shadow:0 2px 4px rgba(0,0,0,0.02);">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px;padding-bottom:10px;border-bottom:2px solid ${t.accentSoft};">
          <div style="display:flex;align-items:center;gap:10px;">
            <div style="width:28px;height:28px;border-radius:50%;background:${t.primary};color:#fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;">${idx + 1}</div>
            <div>
              <div style="font-size:13px;font-weight:800;color:${t.primary};">${escapeHtml(getNamaLengkap(s))}</div>
              <div style="font-size:9px;color:${t.textMuted};margin-top:2px;">
                ${escapeHtml(s.alamat || s.asal || s.kota || s.domisili || '-')} ${tglStr ? '· ' + escapeHtml(tglStr) : ''}
              </div>
            </div>
          </div>
          <span style="display:inline-block;padding:4px 12px;border-radius:999px;background:${badgeBg};color:${badgeColor};font-weight:800;font-size:10px;white-space:nowrap;border:1px solid ${badgeColor}30;">
            ${escapeHtml(statusText)}
          </span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 20px;">${answerRows}</div>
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

// ============================================================
//   ABSENSI PAGE
// ============================================================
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

// ============================================================
//   EVALUASI PAGE
// ============================================================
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

// ============================================================
//   MATERI INFO PAGE
// ============================================================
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

// ============================================================
//   RTL PAGE
// ============================================================
function buildRtlPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const rows = d.rtl.slice(0, 50).map((r, i) => [
    i + 1,
    escapeHtml(getNamaLengkap(r)),
    escapeHtml(r.rencana || r.deskripsi || r.judul || r.kegiatan || r.uraian || '-'),
    escapeHtml(getStatusItem(r))
  ]);
  const inner = `${sectionHeader('7', 'Rencana Tindak Lanjut (RTL) & Penugasan', t)}
    <p style="font-size:11px;color:${t.textMuted};margin:0 0 14px;">Total ${d.rtl.length} RTL tercatat.</p>
    ${tableBlock(['No', 'Peserta', 'Rencana', 'Status'], rows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

// ============================================================
//   TTD SERT PAGE
// ============================================================
function buildTtdSertPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const rows = d.sertifikat.slice(0, 50).map((s, i) => [
    i + 1,
    escapeHtml(getNamaLengkap(s)),
    escapeHtml(s.nomor_sertifikat || s.no_sertifikat || s.nomorSertifikat || s.nomor || '-'),
    escapeHtml(getStatusItem(s))
  ]);
  const inner = `${sectionHeader('8', 'Tanda Tangan & Sertifikat Digital', t)}
    <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-bottom:18px;">
      <div style="padding:16px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Total TTD</div><div style="font-size:26px;font-weight:800;color:${t.primary};">${d.ttd.length}</div></div>
      <div style="padding:16px;background:${t.bgTint};border-radius:10px;"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${t.textMuted};">Sertifikat Terbit</div><div style="font-size:26px;font-weight:800;color:${t.primary};">${d.sertifikat.length}</div></div>
    </div>
    ${tableBlock(['No', 'Nama', 'No. Sertifikat', 'Status'], rows, t)}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

// ============================================================
//   TIM INSTRUKTUR PAGE
// ============================================================
function buildTimInstrukturPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const list = d.timInstruktur || [];
  const withFoto = list.filter(x => getFotoCandidates(x).length > 0).length;
  const withBio = list.filter(x => getDeskripsiInstruktur(x)).length;

  const cards = list.map(x => {
    const nama = getNamaLengkap(x);
    const peran = getPeranInstruktur(x);
    const bio = getDeskripsiInstruktur(x);
    const kontak = getKontakInstruktur(x);
    const initials = getInitials(nama);
    const candidates = getFotoCandidates(x);

    const fotoHtml = candidates.length > 0
      ? `<img src="${escapeHtml(candidates[0])}" alt="${escapeHtml(nama)}"
              data-foto-candidates="${escapeHtml(JSON.stringify(candidates))}" data-foto-idx="0"
              referrerpolicy="no-referrer"
              style="width:80px;height:80px;border-radius:50%;object-fit:cover;border:3px solid ${t.accentSoft};display:block;margin:0 auto 10px;background:${t.bgTint};"
              onerror="if(window.__lpjFotoFallback){window.__lpjFotoFallback(this);}else{this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display='flex';}">
         <div style="width:80px;height:80px;border-radius:50%;background:${t.bgTint};border:3px solid ${t.accentSoft};margin:0 auto 10px;display:none;align-items:center;justify-content:center;font-size:24px;font-weight:800;color:${t.primary};">${initials}</div>`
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
    i + 1, escapeHtml(getNamaLengkap(x)), escapeHtml(getPeranInstruktur(x)),
    escapeHtml(getKontakInstruktur(x) || '-'), getFotoCandidates(x).length > 0 ? '✓' : '—'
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

// ============================================================
//   DOKUMENTASI PAGE
// ============================================================
function buildDokumentasiPage(t, cfg, d, forPrint, pageNum, totalPages) {
  const allDocs = (d.dokumentasi || []).slice(0, 60);
  const withFoto = allDocs.filter(x => getFotoCandidates(x).length > 0).length;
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
      const candidates = getFotoCandidates(doc);
      const ket = doc.keterangan || doc.caption || doc.deskripsi || doc.judul || doc.nama || 'Dokumentasi Kegiatan';
      const tanggal = doc.tanggal || doc.tgl || doc.created_at || doc.uploaded_at || '';

      return `<div style="break-inside:avoid;background:#fff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
        ${candidates.length > 0
          ? `<img src="${escapeHtml(candidates[0])}" alt="${escapeHtml(ket)}"
                 data-foto-candidates="${escapeHtml(JSON.stringify(candidates))}" data-foto-idx="0"
                 referrerpolicy="no-referrer"
                 style="width:100%;height:110px;object-fit:cover;display:block;background:${t.bgTint};"
                 onerror="if(window.__lpjFotoFallback){window.__lpjFotoFallback(this);}else{this.style.display='none';}">`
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
      : `<div style="padding:20px;text-align:center;color:#94a3b8;font-style:italic;font-size:11px;border:1px dashed #cbd5e1;border-radius:8px;">Belum ada foto dokumentasi tersimpan.</div>`}`;
  return pageShell(inner, t, pageNum, totalPages, cfg.judul, forPrint);
}

// ============================================================
//   PROFIL ORGANISASI PAGE
// ============================================================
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

// ============================================================
//   PENGESAHAN PAGE
// ============================================================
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
//   MAIN MARKUP GENERATOR — Two-pass pagination
// ============================================================
function buildA4DocumentMarkup(forPrint = false) {
  const cfg = getFormConfig();
  const t = cfg.theme;
  const d = getScopedData();
  const sections = getSelectedSections();
  const shareUrl = getSharePayloadUrl();
  const qr = buildQrDataUrl(shareUrl, 4, 8);

  const approvedPeserta = d.peserta.filter(p =>
    ['approved','active','aktif','lulus','verified'].includes(getStatusItem(p, '').toLowerCase())
  ).length;
  const layak = d.skrining.filter(s => getStatusItem(s, '').toLowerCase() === 'layak').length;
  const avgPre = computeAvgScore(d.pretest);
  const avgPost = computeAvgScore(d.posttest);
  const rtlDone = d.rtl.filter(r =>
    ['approved','selesai','disetujui','done','completed'].includes(getStatusItem(r, '').toLowerCase())
  ).length;

  // Estimasi jumlah halaman per section
  const detailPagesPeserta = sections.has('peserta')
    ? Math.max(1, Math.ceil(d.peserta.length / 6))
    : 0;
  const alumniPages = sections.has('alumni')
    ? Math.max(1, Math.ceil((d.alumni || []).length / 8))
    : 0;

  const sectionOrder = ['peserta','kader','skrining','absensi','evaluasi','materi_info','rtl','ttd_sertifikat','tim_instruktur','dokumentasi','profil_organisasi','alumni']
    .filter(k => sections.has(k));

  let totalPages = 1 /*cover*/ + 1 /*toc*/ + 1 /*ringkasan*/ + 1 /*pengesahan*/;
  sectionOrder.forEach(k => {
    if (k === 'peserta') totalPages += detailPagesPeserta;
    else if (k === 'alumni') totalPages += alumniPages;
    else totalPages += 1;
  });

  const pageMap = {};
  let cursor = 3;
  pageMap['ringkasan'] = cursor;
  sectionOrder.forEach(k => {
    if (k === 'peserta') { pageMap['peserta'] = cursor + 1; pageMap['peserta_detail'] = cursor + 1; cursor += detailPagesPeserta; }
    else if (k === 'alumni') { pageMap['alumni'] = cursor + 1; cursor += alumniPages; }
    else { pageMap[k] = cursor + 1; cursor += 1; }
  });
  const pengesahanPage = cursor + 1;
  pageMap['pengesahan'] = pengesahanPage;

  // Build pages
  const pages = [];
  pages.push(buildCoverPage(t, cfg, d, qr, forPrint));
  pages.push(buildTocPage(t, cfg, d, sections, pageMap, forPrint, 2, totalPages));
  pages.push(buildRingkasanPage(t, cfg, d, approvedPeserta, layak, avgPre, avgPost, rtlDone, forPrint, 3, totalPages));

  sectionOrder.forEach(k => {
    if (k === 'peserta') {
      pages.push(...buildPesertaPages(t, cfg, d, forPrint, pageMap['peserta'], totalPages));
    } else if (k === 'alumni') {
      pages.push(...buildAlumniPages(t, cfg, d, forPrint, pageMap['alumni'], totalPages));
    } else if (k === 'kader') {
      pages.push(buildKaderPage(t, cfg, d, forPrint, pageMap['kader'], totalPages));
    } else if (k === 'skrining') {
      pages.push(buildSkriningPage(t, cfg, d, forPrint, pageMap['skrining'], totalPages));
    } else if (k === 'absensi') {
      pages.push(buildAbsensiPage(t, cfg, d, forPrint, pageMap['absensi'], totalPages));
    } else if (k === 'evaluasi') {
      pages.push(buildEvaluasiPage(t, cfg, d, forPrint, pageMap['evaluasi'], totalPages));
    } else if (k === 'materi_info') {
      pages.push(buildMateriInfoPage(t, cfg, d, forPrint, pageMap['materi_info'], totalPages));
    } else if (k === 'rtl') {
      pages.push(buildRtlPage(t, cfg, d, forPrint, pageMap['rtl'], totalPages));
    } else if (k === 'ttd_sertifikat') {
      pages.push(buildTtdSertPage(t, cfg, d, forPrint, pageMap['ttd_sertifikat'], totalPages));
    } else if (k === 'tim_instruktur') {
      pages.push(buildTimInstrukturPage(t, cfg, d, forPrint, pageMap['tim_instruktur'], totalPages));
    } else if (k === 'dokumentasi') {
      pages.push(buildDokumentasiPage(t, cfg, d, forPrint, pageMap['dokumentasi'], totalPages));
    } else if (k === 'profil_organisasi') {
      pages.push(buildProfilOrganisasiPage(t, cfg, d, forPrint, pageMap['profil_organisasi'], totalPages));
    }
  });

  pages.push(buildPengesahanPage(t, cfg, d, shareUrl, qr, forPrint, pengesahanPage, totalPages));

  let html = pages.join('');
  html = html.replace(/\s*crossorigin="anonymous"/gi, '');
  return html;
}

function getSelectedSections() {
  const s = new Set();
  document.querySelectorAll('.lpj-sec-cb:checked').forEach(cb => s.add(cb.value));
  return s;
}

// ============================================================
//   RENDER PREVIEW
// ============================================================
function renderA4Preview() {
  const wrapper = getEl('lpjA4PreviewWrapper');
  if (!wrapper) return;
  try {
    wrapper.innerHTML = buildA4DocumentMarkup(false);
    requestAnimationFrame(() => {
      stripCrossoriginFromAllA4Images();
      setTimeout(stripCrossoriginFromAllA4Images, 300);
    });
  } catch (e) {
    console.error('[LPJ] Preview error:', e);
    wrapper.innerHTML = `<div class="alert alert-danger m-3">Terjadi kesalahan saat menyusun pratinjau: ${escapeHtml(e.message)}</div>`;
  }
}

// ============================================================
//   SIGNATURE PADS
// ============================================================
function initSignaturePads() {
  if (typeof window.SignaturePad === 'undefined' && typeof SignaturePad === 'undefined') {
    console.warn('[LPJ] SignaturePad not loaded');
    return;
  }
  const SPCtor = typeof window.SignaturePad !== 'undefined' ? window.SignaturePad : SignaturePad;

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

    try {
      ctx.state.pads[key] = new SPCtor(canvas, {
        backgroundColor: 'rgba(255,255,255,0)',
        penColor: '#0f172a'
      });
      // Restore existing signature if any
      if (ctx.state.signatures[key]) {
        try { ctx.state.pads[key].fromDataURL(ctx.state.signatures[key]); } catch (err) { /* silent */ }
      }
    } catch (err) {
      console.warn('[LPJ] SignaturePad init error for', key, err);
    }
  };

  setupPad('canvasKetua');
  setupPad('canvasSekretaris');
  setupPad('canvasInstruktur');
}

function handleOpenSignModal() {
  initSignaturePads();
  ctx.getModal('lpjSignModal')?.show();
}

function handleSaveSign(e) {
  const btn = e?.currentTarget || getEl('lpjSaveSignBtn');
  const restore = setBtnLoading(btn, true, 'Menyimpan...');

  ['ketua', 'sekretaris', 'instruktur'].forEach(k => {
    const pad = ctx.state.pads[k];
    if (pad && !pad.isEmpty()) {
      try { ctx.state.signatures[k] = pad.toDataURL('image/png'); } catch (err) { /* silent */ }
    }
  });

  setTimeout(() => {
    restore();
    ctx.getModal('lpjSignModal')?.hide();
    renderA4Preview();
    showToast('Tanda tangan tersimpan & tertanam di dokumen', 'success');
  }, 200);
}

// ============================================================
//   BIND EVENTS
// ============================================================
function bindEvents() {
  // Toolbar
  ctx.on(getEl('lpjRefreshBtn'), 'click', handleRefresh);
  ctx.on(getEl('lpjResetConfigBtn'), 'click', handleResetConfig);
  ctx.on(getEl('lpjToggleAllSectionsBtn'), 'click', handleToggleAllSections);
  ctx.on(getEl('lpjRegeneratePreviewBtn'), 'click', () => {
    renderA4Preview();
    showToast('Preview diperbarui', 'info');
  });

  // Export & share
  ctx.on(getEl('lpjDownloadPdfBtn'), 'click', handleDownloadPdf);
  ctx.on(getEl('lpjShareWaBtn'), 'click', handleShareWa);
  ctx.on(getEl('lpjOpenQrModalBtn'), 'click', handleOpenQrModal);
  ctx.on(getEl('lpjCopyShareLinkBtn'), 'click', handleCopyLink);
  ctx.on(getEl('lpjModalCopyUrlBtn'), 'click', handleCopyLink);
  ctx.on(getEl('lpjDownloadQrPngBtn'), 'click', handleDownloadQrPng);
  ctx.on(getEl('lpjModalShareWaBtn'), 'click', handleShareWa);

  // Sign
  ctx.on(getEl('lpjOpenSignBtn'), 'click', handleOpenSignModal);
  ctx.on(getEl('lpjSaveSignBtn'), 'click', handleSaveSign);
  document.querySelectorAll('[data-clear-sign]').forEach(btn => {
    ctx.on(btn, 'click', () => {
      const key = btn.dataset.clearSign;
      const pad = ctx.state.pads[key];
      if (pad && typeof pad.clear === 'function') pad.clear();
      ctx.state.signatures[key] = null;
    });
  });

  // Filter & config re-render
  ctx.on(getEl('lpjLokasiFilter'), 'change', () => {
    updateSummaryCards();
    renderA4Preview();
  });

  ctx.on(getEl('lpjCoverTheme'), 'change', renderA4Preview);

  ['lpjJudulUtama','lpjSubJudul','lpjNomorDokumen','lpjPeriode','lpjPenyelenggara',
   'lpjKetuaPanitia','lpjSekretarisPanitia','lpjKoordinatorInstruktur','lpjRingkasanEksekutif'
  ].forEach(id => {
    const el = getEl(id);
    if (el) ctx.on(el, 'input', debounce(renderA4Preview, 400));
  });

  // Section checkboxes
  document.querySelectorAll('.lpj-sec-cb').forEach(cb => {
    ctx.on(cb, 'change', renderA4Preview);
  });

  // Escape key cleanup
  ctx.on(window, 'keydown', (e) => {
    if (e.key === 'Escape') {
      // Bootstrap handles modal close automatically
    }
  });
}

// ============================================================
//   HANDLERS
// ============================================================
async function handleRefresh(e) {
  const btn = e?.currentTarget || getEl('lpjRefreshBtn');
  const restore = setBtnLoading(btn, true, 'Memuat...');
  try {
    await collectAllAdminData(true);
    showToast('Data LPJ disegarkan', 'success');
  } catch (err) {
    showToast('Gagal: ' + err.message, 'error');
  } finally {
    restore();
  }
}

function handleResetConfig(e) {
  if (!confirm('Reset semua konfigurasi ke pengaturan awal?')) return;
  const setVal = (id, val) => { const el = getEl(id); if (el) el.value = val; };
  setVal('lpjCoverTheme', DEFAULT_CONFIG.coverTheme);
  setVal('lpjJudulUtama', DEFAULT_CONFIG.judul);
  setVal('lpjSubJudul', DEFAULT_CONFIG.subJudul);
  setVal('lpjPenyelenggara', DEFAULT_CONFIG.penyelenggara);
  setVal('lpjKetuaPanitia', DEFAULT_CONFIG.ketuaPanitia);
  setVal('lpjSekretarisPanitia', DEFAULT_CONFIG.sekretarisPanitia);
  setVal('lpjKoordinatorInstruktur', DEFAULT_CONFIG.koordinatorInstruktur);
  setVal('lpjRingkasanEksekutif', '');
  initDefaultDateFields();
  document.querySelectorAll('.lpj-sec-cb').forEach(cb => cb.checked = true);
  renderA4Preview();
  showToast('Konfigurasi direset', 'success');
}

function handleToggleAllSections(e) {
  const btn = e?.currentTarget || getEl('lpjToggleAllSectionsBtn');
  const all = document.querySelectorAll('.lpj-sec-cb');
  const allChecked = Array.from(all).every(cb => cb.checked);
  all.forEach(cb => cb.checked = !allChecked);
  if (btn) btn.textContent = allChecked ? 'Pilih Semua' : 'Hapus Pilihan';
  renderA4Preview();
}

function handleDownloadPdf(e) {
  const btn = e?.currentTarget || getEl('lpjDownloadPdfBtn');
  const restore = setBtnLoading(btn, true, 'Menyiapkan...');
  try {
    renderA4Preview();
    setTimeout(() => {
      restore();
      window.print();
      showToast('Dialog cetak dibuka — pilih "Save as PDF"', 'info');
    }, 600);
  } catch (err) {
    restore();
    showToast('Gagal membuka print: ' + err.message, 'error');
  }
}

function handleShareWa(e) {
  try {
    const url = buildWhatsAppShareUrl();
    window.open(url, '_blank', 'noopener');
  } catch (err) {
    showToast('Gagal membuka WhatsApp', 'error');
  }
}

function handleOpenQrModal() {
  const container = getEl('lpjQrCanvasContainer');
  const urlInput = getEl('lpjShareUrlInput');
  const titleEl = getEl('lpjQrDocTitle');
  const subEl = getEl('lpjQrDocSub');

  const shareUrl = getSharePayloadUrl();
  const cfg = getFormConfig();

  if (container) {
    container.innerHTML = '';
    try {
      const qrEl = generateQrCanvasElement(shareUrl, { cellSize: 6, margin: 14 });
      container.appendChild(qrEl);
    } catch (err) {
      container.innerHTML = '<div class="text-muted small">QR tidak dapat dibuat</div>';
    }
  }

  if (urlInput) urlInput.value = shareUrl;
  if (titleEl) titleEl.textContent = cfg.judul;
  if (subEl) subEl.textContent = cfg.subJudul;

  ctx.getModal('lpjQrShareModal')?.show();
}

async function handleCopyLink() {
  try {
    const url = getSharePayloadUrl();
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(url);
    } else {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    showToast('Tautan verifikasi disalin', 'success');
  } catch (err) {
    showToast('Gagal menyalin tautan', 'error');
  }
}

function handleDownloadQrPng() {
  try {
    const shareUrl = getSharePayloadUrl();
    const qrFn = getQRCodeFn();
    if (!qrFn) throw new Error('Library QR tidak tersedia');
    const qr = qrFn(0, 'M'); qr.addData(shareUrl); qr.make();
    const n = qr.getModuleCount();
    const cs = 8, mg = 16;
    const size = n * cs + mg * 2;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const c2d = canvas.getContext('2d');
    c2d.fillStyle = '#fff'; c2d.fillRect(0, 0, size, size);
    c2d.fillStyle = '#0f172a';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
      if (qr.isDark(r, c)) c2d.fillRect(mg + c * cs, mg + r * cs, cs, cs);
    const link = document.createElement('a');
    link.download = `qr-lpj-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('QR Code diunduh', 'success');
  } catch (err) {
    showToast('Gagal download QR: ' + err.message, 'error');
  }
}

// ============================================================
//   EXPORT DEFAULT
// ============================================================
export default { mount, unmount };

console.log(
  '%c LPJ View v4.0.0 — FULL FIX & ALL FIELDS COMPLETE ',
  'background:#2563eb;color:#fff;padding:2px 6px;border-radius:4px;font-weight:600;'
);