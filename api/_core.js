'use strict';
/**
 * Logika bisnis Kemala Bhayangkari Swimming Club (port dari Code.gs ke MongoDB).
 * Semua akses data lewat objek `db` (lihat _db.js), supaya mudah diuji.
 * Tanggal disimpan sebagai teks 'YYYY-MM-DD', jam 'HH:mm', stempel waktu 'YYYY-MM-DDTHH:mm:ss' (waktu Jakarta).
 */
const crypto = require('crypto');

const CFG = {
  SESSION_HOURS: 6,
  MAX_FAIL: 5,
  LOCK_MIN: 15,
  PELATIH_BOLEH_ADMINISTRASI: true,
  TARIF_PRIVAT: 150000,
  LOKASI_PRIVAT: 'Kolam Akuatik UNNES',
  SUB_KELAS: ['Tukik 1', 'Tukik 2', 'Tukik 3'],
  PELATIH_SUB: { 'Tukik 1': 'Winda Laila Arneta R', 'Tukik 2': 'Muhammad Rahmat Rizqiyansyah', 'Tukik 3': 'Herisca Via Anggraini' },
  SUB_MASUK: {},
  SANDI_AWAL: 'Kbsc123456',
  FOTO_WAJIB: false,
  TZ: 'Asia/Jakarta'
};
const HARI = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
const NOMOR = {
  Standar: { gaya: ['Gaya Bebas', 'Gaya Dada', 'Gaya Punggung', 'Gaya Kupu-Kupu'], jarak: [25, 50, 100, 200, 400, 800] },
  Fins: { gaya: ['Gaya Bebas', 'Gaya Punggung', 'Gaya Kupu-Kupu'], jarak: [25, 50, 100] },
  Papan: { gaya: ['Gaya Bebas', 'Gaya Dada'], jarak: [25, 50] }
};

// ---------- Waktu ----------
function nowParts(d) {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: CFG.TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const o = {}; f.formatToParts(d || new Date()).forEach(p => { o[p.type] = p.value; });
  return o;
}
const today_ = () => { const o = nowParts(); return o.year + '-' + o.month + '-' + o.day; };
const nowTs_ = () => { const o = nowParts(); return o.year + '-' + o.month + '-' + o.day + 'T' + o.hour + ':' + o.minute + ':' + o.second; };
const nowHm_ = () => { const o = nowParts(); return o.hour + ':' + o.minute; };
const hariDari_ = ymd => HARI[(new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))).getDay() + 6) % 7];
const tglTs_ = ts => String(ts).slice(0, 10);
const hmTs_ = ts => String(ts).slice(11, 16);
const mnt_ = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
function dparse_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) throw new Error('Format tanggal tidak valid.');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new Error('Format tanggal tidak valid.');
  return String(s);
}
const pad_ = (n, w) => ('0000' + n).slice(-w);
const nrm_ = s => String(s || '').toLowerCase().replace(/[\s._-]+/g, '');
const str_ = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

// ---------- Kata sandi (scrypt) ----------
function hashSandi(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return 's1$' + salt + '$' + crypto.scryptSync(String(pw), salt, 32).toString('hex');
}
function cekSandi(pw, hash) {
  const m = /^s1\$([0-9a-f]+)\$([0-9a-f]+)$/.exec(String(hash || ''));
  if (!m) return false;
  const a = crypto.scryptSync(String(pw), m[1], 32), b = Buffer.from(m[2], 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- Pembantu ----------
function nextId(prefix, rows, key, width) {
  let max = 0;
  const re = new RegExp('^' + prefix.replace(/[/]/g, '\\/') + '(\\d+)$');
  rows.forEach(r => { const m = re.exec(String(r[key] || '')); if (m) max = Math.max(max, Number(m[1])); });
  return { n: max, make: k => prefix + pad_(max + k, width) };
}
const levelNama_ = (levels, n) => { const l = levels.find(x => Number(x.n) === Number(n)); return l ? String(l.nama).replace(/^Kelas\s+/, '') : ''; };
const fmtWaktu_ = sec => { if (!(sec > 0)) return ''; const m = Math.floor(sec / 60), s = sec - m * 60; return pad_(m, 2) + ':' + (s < 10 ? '0' : '') + s.toFixed(2); };

function needAdmin_(u) {
  if (u.peran === 'Administrator' || (u.peran === 'Pelatih' && CFG.PELATIH_BOLEH_ADMINISTRASI)) return;
  throw new Error('Hanya administrator yang diizinkan.');
}
function needAdminSaja_(u) { // SPP dan pembayaran: hanya administrator, pelatih tidak boleh
  if (u.peran !== 'Administrator') throw new Error('Hanya administrator yang diizinkan.');
}
function needStaf_(u, pesan) { if (u.peran === 'Atlet') throw new Error(pesan || 'Tidak diizinkan.'); }

// ---------- Pintu masuk ----------
async function route(db, p) {
  if (p.action === 'login') return login_(db, p);
  if (p.action === 'daftar') return daftar_(db, p);
  const u = await session_(db, p.token);
  if (p.action === 'bootstrap') return bootstrap_(db, u);
  const A = actions[p.action];
  if (!A) throw new Error('Aksi tidak dikenal.');
  return A(db, u, p);
}

// ---------- Login dan sesi ----------
async function login_(db, p) {
  const id = nrm_(p.username), pw = String(p.password || '').trim();
  const key = 'fail:' + id, now = Date.now();
  if (db.bersihKV && Math.random() < 0.1) await db.bersihKV();
  const f = await db.getKV(key);
  if (f && f.exp > now && f.n >= CFG.MAX_FAIL) throw new Error('Terlalu banyak percobaan. Coba lagi dalam ' + CFG.LOCK_MIN + ' menit.');
  const akun = await db.all('akun'), atlet = await db.all('atlet');
  let a = null;
  for (const r of akun) {
    if (!r.peran) continue;
    const at = r.peran === 'Atlet' ? atlet.find(x => x.nia === r.nia) : null;
    const login = r.peran === 'Atlet' ? r.nia : r.username, nama = r.peran === 'Atlet' ? (at ? at.nama : '') : r.nama;
    if (id && (nrm_(login) === id || nrm_(nama) === id)) { a = { doc: r, peran: r.peran, nia: r.peran === 'Atlet' ? r.nia : '', u: String(login).toLowerCase(), nama, ok: r.status === 'Aktif' }; break; }
  }
  if (!a || !a.doc.sandi || !cekSandi(pw, a.doc.sandi)) {
    await db.putKV(key, { n: ((f && f.exp > now) ? f.n : 0) + 1, exp: now + CFG.LOCK_MIN * 60000 });
    throw new Error('Username/NIA atau kata sandi tidak cocok.');
  }
  if (!a.ok) throw new Error('Akun ini belum aktif. Hubungi administrator klub.');
  await db.delKV(key);
  const user = { u: a.u, nama: a.nama, peran: a.peran, nia: a.nia, wajib: !!a.doc.wajib };
  const token = crypto.randomBytes(32).toString('hex');
  await db.putKV('s:' + token, { user, exp: now + CFG.SESSION_HOURS * 3600000 });
  await db.set('akun', a.doc, { loginTerakhir: nowTs_() });
  return { token, user };
}
async function session_(db, token) {
  const s = token ? await db.getKV('s:' + token) : null;
  if (!s || s.exp < Date.now()) throw new Error('Sesi berakhir. Silakan masuk lagi.');
  return s.user;
}

// ---------- Membaca data ----------
async function bootstrap_(db, u) {
  const isAtlet = u.peran === 'Atlet', isAdmin = u.peran === 'Administrator', td = today_();
  const [atlet, absensi, prestasi, jadwal, program, absenPel, level, kej, rapor, sert, perk, berita, cperk, privat, akun, spp, bayar, daftar] =
    await Promise.all(['atlet', 'absensi', 'prestasi', 'jadwal', 'program', 'absensiPelatih', 'level', 'kejuaraan', 'rapor', 'sertifikat', 'perkembangan', 'berita', 'catatanPerk', 'privat', 'akun', 'spp', 'pembayaran', 'pendaftaran'].map(n => db.all(n)));
  const nm = {}; atlet.forEach(a => { nm[a.nia] = a.nama; });
  const db_ = { today: td, kejuaraan: [], level: [], sertifikat: [], privat: [], perkembangan: [], catatanPerk: [], berita: [], ranking: [], pelatih: [], spp: [], bayar: [], rapor: [], pendaftaran: [], akun: [], atlet: [], absensi: [], prestasi: [], jadwal: [], program: {}, absenPel: [] };

  atlet.forEach(r => {
    if (!r.nia || (isAtlet && r.nia !== u.nia)) return;
    db_.atlet.push({ nia: r.nia, nama: r.nama, status: r.status, pel: r.pel, gaya: r.gaya, level: Number(r.level) || 1, hp: isAtlet ? '' : r.hp, lp: r.lp || '', sub: r.sub || '', tempat: r.tempat || '', agama: r.agama || '', lahir: r.lahir || '' }); // NIK tidak pernah dikirim
  });
  absensi.forEach(r => {
    if (!r.nia || (isAtlet && r.nia !== u.nia)) return;
    db_.absensi.push({ ts: String(r.ts).slice(0, 16), tgl: tglTs_(r.ts), jam: r.status === 'Hadir' ? hmTs_(r.ts) : '', nia: r.nia, status: r.status, alasan: r.alasan || '' });
  });
  prestasi.forEach(r => {
    if (!r.nia || (isAtlet && r.nia !== u.nia)) return;
    db_.prestasi.push({ tgl: r.tgl, kej: r.kej, nia: r.nia, gaya: r.gaya, nomor: Number(r.nomor), sec: Number(r.sec) || 0, w: fmtWaktu_(Number(r.sec)), rank: Number(r.rank), medali: { 1: 'Emas', 2: 'Perak', 3: 'Perunggu' }[r.rank] || (r.rank ? '-' : '') });
  });
  jadwal.forEach(r => {
    if (!r.hari) return;
    const total = r.prog ? program.filter(x => x.id === r.prog).reduce((s, x) => s + (Number(x.jarak) || 0), 0) : 0;
    db_.jadwal.push({ hari: r.hari, sesi: r.sesi, mulai: r.mulai, selesai: r.selesai, lokasi: r.lokasi, kel: r.kel, pel: r.pel, prog: r.prog, total });
  });
  program.forEach(r => {
    if (!r.id) return;
    (db_.program[r.id] = db_.program[r.id] || []).push({ n: r.blok, d: r.deskripsi, m: Number(r.jarak) || 0 });
  });
  const namaAkun = {}; akun.forEach(a => { if (a.peran !== 'Atlet') namaAkun[String(a.username).toLowerCase()] = a.nama; });
  if (!isAtlet) {
    absenPel.forEach(r => {
      if (!r.user) return;
      const nama = namaAkun[r.user] || '', tgl = tglTs_(r.ts), jam = hmTs_(r.ts);
      const j = jadwal.find(x => x.hari === hariDari_(tgl) && x.pel === nama);
      const telat = r.status === 'Hadir' && j ? Math.max(0, mnt_(jam) - mnt_(j.mulai)) : '';
      db_.absenPel.push({ ts: String(r.ts).slice(0, 16), tgl, user: r.user, nama, status: r.status, jam: r.status === 'Hadir' ? jam : '', telat, alasan: r.alasan || '', out: r.out || '', durasi: r.status === 'Hadir' && r.out ? mnt_(r.out) - mnt_(jam) : '', foto: r.foto || '' });
    });
  }
  // modul lain
  level.sort((a, b) => a.n - b.n).forEach(r => {
    const ls = x => String(x || '').split(';').map(y => y.trim()).filter(Boolean);
    db_.level.push({ n: Number(r.n), nama: r.nama, fokus: r.fokus, materi: ls(r.materi), kriteria: ls(r.kriteria), jarak: Number(r.jarak) || 0, frek: String(r.frek || ''), usia: r.usia || '', pelatih: r.pelatih || '' });
  });
  kej.forEach(r => { if (r.nama) db_.kejuaraan.push({ id: r.id, nama: r.nama, tingkat: r.tingkat, mulai: r.mulai || '', selesai: r.selesai || '', lokasi: r.lokasi, pen: r.pen, batas: r.batas || '', biaya: Number(r.biaya) || 0, kelas: r.kelas || '', kontak: r.kontak || '', ket: r.ket || '', waktu: r.waktu || '', daftar: r.daftar || '' }); });
  rapor.forEach(r => {
    if (!r.nia || (isAtlet && r.nia !== u.nia)) return;
    const s = (r.s || []).map(Number), rata = s.length ? Math.round(s.reduce((x, y) => x + y, 0) / s.length * 10) / 10 : 0;
    const ab = absensi.filter(x => x.nia === r.nia && tglTs_(x.ts) >= r.mulai && tglTs_(x.ts) <= r.akhir);
    const hadir = ab.length ? ab.filter(x => x.status === 'Hadir').length / ab.length : 0;
    db_.rapor.push({ id: r.id, periode: r.periode, mulai: r.mulai, akhir: r.akhir, nia: r.nia, nama: nm[r.nia] || '', s, rata, predikat: rata >= 85 ? 'A (Sangat Baik)' : rata >= 75 ? 'B (Baik)' : rata >= 65 ? 'C (Cukup)' : 'D (Perlu Bimbingan)', hadir, pelatih: r.pelatih, catatan: r.catatan, target: r.target });
  });
  sert.forEach(r => {
    if (!r.no || (isAtlet && (r.nia !== u.nia || r.status !== 'Terbit'))) return;
    db_.sertifikat.push({ no: r.no, tgl: r.tgl, nia: r.nia, nama: nm[r.nia] || '', jenis: r.jenis, judul: r.judul, ket: r.ket || '', ttd1: r.ttd1 || '', ttd2: r.ttd2 || '', status: r.status });
  });
  perk.forEach(r => {
    if (!r.id || (isAtlet && r.nia !== u.nia)) return;
    db_.perkembangan.push({ id: r.id, tgl: r.tgl, nia: r.nia, nama: nm[r.nia] || '', gaya: r.gaya, jarak: Number(r.jarak), detik: Number(r.detik), catatan: r.catatan || '', oleh: r.oleh || '', jenis: r.jenis || 'Standar' });
  });
  berita.forEach(r => {
    if (!r.id || (isAtlet && r.status !== 'Tayang')) return;
    db_.berita.push({ id: r.id, tgl: r.tgl, judul: r.judul, kat: r.kat, atlet: r.atlet || '', kej: r.kej || '', nomor: r.nomor || '', rank: String(r.rank || ''), hasil: r.hasil || '', ucapan: r.ucapan || '', poster: r.poster ? '/api?f=' + r.poster : '', status: r.status || 'Tayang', oleh: r.oleh || '' });
  });
  db_.ranking = rankingData_(u, atlet, level, perk);
  cperk.forEach(r => {
    if (!r.id || (isAtlet && r.nia !== u.nia)) return;
    db_.catatanPerk.push({ id: r.id, tgl: r.tgl, nia: r.nia, nama: nm[r.nia] || '', kes: r.kes || '', saran: r.saran || '', oleh: r.oleh || '' });
  });
  privat.forEach(r => {
    if (!r.id || (isAtlet && r.nia !== u.nia)) return;
    db_.privat.push({ id: r.id, tgl: r.tgl, mulai: r.mulai, selesai: r.selesai, nia: r.nia, nama: nm[r.nia] || '', pel: r.pel, lokasi: r.lokasi || '', tarif: Number(r.tarif) || 0, status: r.status, bayar: r.bayar, catatan: r.catatan || '', oleh: r.oleh || '' });
  });
  akun.forEach(a => { if (a.peran === 'Pelatih' && a.nama) db_.pelatih.push(a.nama); });
  if (isAdmin || isAtlet) { // data SPP dan pembayaran: administrator, dan atlet untuk miliknya sendiri
    const dibayar = {}; bayar.forEach(b => { dibayar[b.id] = (dibayar[b.id] || 0) + (Number(b.jumlah) || 0); });
    const niaSpp = {};
    spp.forEach(r => {
      niaSpp[r.id] = r.nia;
      if (!r.id || (isAtlet && r.nia !== u.nia)) return;
      db_.spp.push({ id: r.id, periode: r.periode, nia: r.nia, nama: nm[r.nia] || '', nominal: Number(r.nominal) || 0, tempo: r.tempo || '', dibayar: dibayar[r.id] || 0, catatan: r.catatan || '' });
    });
    bayar.forEach(b => {
      const nia = niaSpp[b.id]; if (!b.id || !nia || (isAtlet && nia !== u.nia)) return;
      db_.bayar.push({ tgl: b.tgl, id: b.id, nia, jumlah: Number(b.jumlah) || 0, metode: b.metode, ref: b.ref || '' });
    });
  }
  if (!isAtlet && (isAdmin || CFG.PELATIH_BOLEH_ADMINISTRASI)) {
    daftar.forEach(r => {
      if (!r.id) return;
      const usia = r.lahir ? Math.floor((Date.parse(td) - Date.parse(r.lahir)) / 31557600000) : 0;
      db_.pendaftaran.push({ id: r.id, tgl: r.tgl || '', nama: r.nama, lp: r.lp, lahir: r.lahir || '', usia, ortu: r.ortu, hp: r.hp, alamat: r.alamat, status: r.status, nia: r.nia || '', catatan: r.catatan || '' });
    });
  }
  if (isAdmin) akun.forEach(a => {
    if (!a.peran) return;
    const at = a.peran === 'Atlet' ? atlet.find(x => x.nia === a.nia) : null;
    db_.akun.push({ u: String(a.peran === 'Atlet' ? a.nia : a.username).toLowerCase(), nama: a.peran === 'Atlet' ? (at ? at.nama : '') : a.nama, peran: a.peran, status: a.status, ok: a.status === 'Aktif', wajib: !!a.wajib }); // kata sandi tidak pernah dikirim
  });
  return db_;
}

function rankingData_(u, atlet, level, perk) {
  const info = {};
  atlet.forEach(r => { if (r.nia && r.status === 'Aktif') info[r.nia] = { nama: r.nama, lp: r.lp, kelas: levelNama_(level, r.level || 1), sub: r.sub || '' }; });
  const best = {};
  perk.forEach(v => {
    if (!v.id || !info[v.nia]) return;
    const jenis = v.jenis || 'Standar', key = [v.nia, jenis, v.gaya, v.jarak].join('|'), detik = Number(v.detik);
    if (!(detik > 0)) return;
    if (!best[key] || detik < best[key].detik) best[key] = { nia: v.nia, jenis, gaya: v.gaya, jarak: Number(v.jarak), detik, tgl: v.tgl };
  });
  return Object.keys(best).map(k => {
    const b = best[k], f = info[b.nia], o = { nama: f.nama, lp: f.lp, kelas: f.kelas, sub: f.sub, jenis: b.jenis, gaya: b.gaya, jarak: b.jarak, detik: b.detik, tgl: b.tgl, me: b.nia === u.nia };
    if (u.peran !== 'Atlet') o.nia = b.nia;
    return o;
  });
}

// ---------- Pendaftaran publik ----------
async function daftar_(db, p) {
  const nama = str_(p.nama, 200), ortu = str_(p.ortu, 200), hp = String(p.hp || '').replace(/[^0-9+]/g, ''), alamat = str_(p.alamat, 1000);
  if (nama.length < 3 || nama.length > 80) throw new Error('Nama lengkap tidak valid.');
  if (['L', 'P'].indexOf(p.lp) < 0) throw new Error('Pilih jenis kelamin.');
  if (ortu.length < 3) throw new Error('Isi nama orang tua atau wali.');
  if (hp.length < 8 || hp.length > 16) throw new Error('Nomor HP tidak valid.');
  const lahir = dparse_(p.lahir), usia = (Date.now() - Date.parse(lahir)) / 31557600000;
  if (usia < 5 || usia > 40) throw new Error('Usia harus antara 5 sampai 40 tahun.');
  const k1 = 'daftar:' + hp, k2 = 'daftar:semua', now = Date.now();
  const [c1, c2] = await Promise.all([db.getKV(k1), db.getKV(k2)]);
  const n1 = c1 && c1.exp > now ? c1.n : 0, n2 = c2 && c2.exp > now ? c2.n : 0;
  if (n1 >= 3 || n2 >= 40) throw new Error('Terlalu banyak pendaftaran. Coba lagi besok.');
  const rows = await db.all('pendaftaran'), id = nextId('PD-', rows, 'id', 3).make(1);
  await db.add('pendaftaran', { id, tgl: today_(), nama, lp: p.lp, lahir, ortu, hp, alamat: alamat.slice(0, 150), status: 'Menunggu', nia: '', catatan: '', oleh: '' });
  await db.putKV(k1, { n: n1 + 1, exp: now + 86400000 });
  await db.putKV(k2, { n: n2 + 1, exp: now + 86400000 });
  return { id };
}

// ---------- Aksi (butuh login) ----------
const actions = {};

function checkStatus_(p) {
  if (['Hadir', 'Izin', 'Sakit'].indexOf(p.status) < 0) throw new Error('Status tidak valid.');
  if (p.status !== 'Hadir' && !String(p.alasan || '').trim()) throw new Error('Alasan wajib diisi untuk izin atau sakit.');
  return p.status === 'Hadir' ? '' : String(p.alasan).trim().slice(0, 200);
}
async function simpanFile_(db, kind, dataUri, maxLen, nama) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUri));
  if (!m || m[1].length > maxLen) throw new Error(kind === 'poster' ? 'Poster tidak valid atau terlalu besar.' : 'Foto tidak valid atau terlalu besar.');
  const id = crypto.randomBytes(12).toString('hex');
  await db.add('files', { fid: id, kind, nama, data: m[1], type: 'image/jpeg' });
  return id;
}

actions.absenAtlet = async (db, u, p) => {
  if (u.peran !== 'Atlet') throw new Error('Hanya atlet yang dapat absen di sini.');
  const alasan = checkStatus_(p), td = today_();
  const [atlet, level, jadwal, absensi] = await Promise.all([db.all('atlet'), db.all('level'), db.all('jadwal'), db.all('absensi')]);
  const a = atlet.find(x => x.nia === u.nia) || {};
  const kelas = levelNama_(level, a.level || 1), sub = a.sub || '';
  const kl = [kelas]; if (sub) kl.push(sub); if (CFG.SUB_MASUK[sub]) kl.push(CFG.SUB_MASUK[sub]);
  if (p.status === 'Hadir') {
    const hr = hariDari_(td);
    const ada = jadwal.some(r => r.hari === hr && String(r.kel).split(/[&,]/).map(x => x.trim()).some(c => kl.indexOf(c) >= 0));
    if (!ada) throw new Error('Tidak ada sesi latihan untuk kelas ' + kelas + ' hari ini.');
  }
  if (absensi.some(r => r.nia === u.nia && tglTs_(r.ts) === td)) throw new Error('Anda sudah absen hari ini.');
  await db.add('absensi', { ts: nowTs_(), nia: u.nia, status: p.status, alasan, sumber: 'Web' });
  return { ok: true };
};

actions.pelatihIn = async (db, u, p) => {
  if (u.peran !== 'Pelatih') throw new Error('Hanya pelatih yang dapat check-in di sini.');
  const alasan = checkStatus_(p), td = today_();
  const rows = await db.all('absensiPelatih');
  if (rows.some(r => r.user === u.u && tglTs_(r.ts) === td)) throw new Error('Anda sudah check-in hari ini.');
  let foto = '';
  if (p.status === 'Hadir') {
    if (CFG.FOTO_WAJIB && !p.foto) throw new Error('Foto bukti wajib diunggah.');
    if (p.foto) foto = await simpanFile_(db, 'foto', p.foto, 1500000, u.u + '_' + td);
  }
  await db.add('absensiPelatih', { ts: nowTs_(), user: u.u, status: p.status, alasan, sumber: 'Web', out: '', foto });
  return { ok: true };
};

actions.pelatihOut = async (db, u) => {
  if (u.peran !== 'Pelatih') throw new Error('Hanya pelatih yang dapat check-out di sini.');
  const td = today_(), r = (await db.all('absensiPelatih')).find(x => x.user === u.u && tglTs_(x.ts) === td);
  if (!r) throw new Error('Anda belum check-in hari ini.');
  if (r.status !== 'Hadir') throw new Error('Check-out hanya untuk status Hadir.');
  if (r.out) throw new Error('Anda sudah check-out hari ini.');
  await db.set('absensiPelatih', r, { out: nowHm_() });
  return { ok: true };
};

actions.lihatFoto = async (db, u, p) => {
  const id = String(p.id || '');
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) throw new Error('Foto tidak valid.');
  const r = (await db.all('absensiPelatih')).find(x => x.foto === id);
  if (!r) throw new Error('Foto tidak ditemukan.');
  if (u.peran !== 'Administrator' && r.user !== u.u) throw new Error('Tidak diizinkan.');
  const f = (await db.all('files')).find(x => x.fid === id && x.kind === 'foto');
  if (!f) throw new Error('Foto tidak ditemukan.');
  return { data: 'data:' + f.type + ';base64,' + f.data };
};

actions.addJadwal = async (db, u, p) => {
  needStaf_(u);
  if (HARI.indexOf(p.hari) < 0 || !/^\d\d:\d\d$/.test(p.mulai) || !/^\d\d:\d\d$/.test(p.selesai)) throw new Error('Data jadwal tidak valid.');
  const rows = await db.all('jadwal');
  await db.add('jadwal', { id: nextId('J-', rows, 'id', 3).make(1), hari: p.hari, sesi: p.mulai < '12:00' ? 'Pagi' : 'Sore', mulai: p.mulai, selesai: p.selesai, lokasi: str_(p.lokasi, 80), kel: str_(p.kel, 40), pel: str_(p.pel, 80), prog: '' });
  return { ok: true };
};

actions.absenMassal = async (db, u, p) => {
  needStaf_(u);
  const items = p.items;
  if (!Array.isArray(items) || !items.length || items.length > 300) throw new Error('Daftar absensi tidak valid.');
  const valid = ['Hadir', 'Izin', 'Sakit', 'Alpa'], td = today_(), now = nowTs_();
  const atlet = await db.all('atlet'), aktif = {}; atlet.forEach(a => { if (a.nia && a.status === 'Aktif') aktif[a.nia] = 1; });
  items.forEach(it => { if (valid.indexOf(it.status) < 0 || !aktif[it.nia]) throw new Error('Data absensi tidak valid.'); });
  const rows = await db.all('absensi'), ada = {}; rows.forEach(r => { if (tglTs_(r.ts) === td) ada[r.nia] = r; });
  let n = 0;
  for (const it of items) {
    const izin = it.status === 'Izin' || it.status === 'Sakit';
    const alasan = izin ? (str_(it.alasan, 200) || 'Dicatat pelatih') : '';
    const r = ada[it.nia];
    if (r) { if (r.status === it.status) continue; await db.set('absensi', r, { ts: now, status: it.status, alasan, sumber: 'Pelatih' }); }
    else await db.add('absensi', { ts: now, nia: it.nia, status: it.status, alasan, sumber: 'Pelatih' });
    n++;
  }
  return { disimpan: n };
};

actions.terimaPendaftaran = async (db, u, p) => {
  needAdmin_(u);
  const [daftar, atlet, akun] = await Promise.all([db.all('pendaftaran'), db.all('atlet'), db.all('akun')]);
  const d = daftar.find(x => x.id === p.id);
  if (!d) throw new Error('Pendaftaran tidak ditemukan.');
  if (d.status !== 'Menunggu') throw new Error('Pendaftaran ini sudah diproses.');
  let maxN = 0; atlet.forEach(a => { const m = /-(\d+)$/.exec(String(a.nia)); if (m) maxN = Math.max(maxN, Number(m[1])); });
  const nia = 'KB-' + today_().slice(0, 4) + '-' + pad_(maxN + 1, 3);
  await db.add('atlet', { nia, nama: d.nama, lp: d.lp, lahir: d.lahir, status: 'Aktif', pel: '', gaya: 'Gaya Bebas', gabung: today_(), hp: d.hp, level: 1, tempat: '', agama: '', nik: '', sub: '' });
  await db.add('akun', { id: nextId('A-', akun, 'id', 3).make(1), peran: 'Atlet', nia, username: '', nama: '', sandi: hashSandi(CFG.SANDI_AWAL), status: 'Aktif', wajib: false, loginTerakhir: '' });
  await db.set('pendaftaran', d, { status: 'Diterima', nia, catatan: '', oleh: u.nama });
  return { nia };
};

actions.tolakPendaftaran = async (db, u, p) => {
  needAdmin_(u);
  const d = (await db.all('pendaftaran')).find(x => x.id === p.id);
  if (!d) throw new Error('Pendaftaran tidak ditemukan.');
  if (d.status !== 'Menunggu') throw new Error('Pendaftaran ini sudah diproses.');
  await db.set('pendaftaran', d, { status: 'Ditolak', nia: '', catatan: str_(p.catatan, 150), oleh: u.nama });
  return { ok: true };
};

actions.generateSPP = async (db, u, p) => {
  needAdminSaja_(u);
  if (!/^\d{4}-\d{2}$/.test(String(p.periode))) throw new Error('Periode harus berformat YYYY-MM.');
  const nominal = Number(p.nominal);
  if (!(nominal > 0) || nominal > 100000000) throw new Error('Nominal tidak valid.');
  const tempo = dparse_(p.tempo);
  const [atlet, spp] = await Promise.all([db.all('atlet'), db.all('spp')]);
  const ada = {}; spp.forEach(s => { ada[s.periode + '|' + s.nia] = 1; });
  const id = nextId('T-', spp, 'id', 4); let n = 0;
  for (const a of atlet) {
    if (!a.nia || a.status !== 'Aktif' || ada[p.periode + '|' + a.nia]) continue;
    n++;
    await db.add('spp', { id: id.make(n), periode: p.periode, nia: a.nia, nominal, tempo, catatan: '' });
  }
  return { dibuat: n };
};

actions.catatBayar = async (db, u, p) => {
  needAdminSaja_(u);
  const jumlah = Number(p.jumlah);
  if (!(jumlah > 0)) throw new Error('Jumlah pembayaran tidak valid.');
  if (['Tunai', 'Transfer', 'QRIS'].indexOf(p.metode) < 0) throw new Error('Metode tidak valid.');
  const [spp, bayar] = await Promise.all([db.all('spp'), db.all('pembayaran')]);
  const t = spp.find(x => x.id === p.id);
  if (!t) throw new Error('Tagihan tidak ditemukan.');
  const sisa = Math.max(0, (Number(t.nominal) || 0) - bayar.filter(b => b.id === p.id).reduce((s, b) => s + (Number(b.jumlah) || 0), 0));
  if (sisa <= 0) throw new Error('Tagihan ini sudah lunas.');
  if (jumlah > sisa) throw new Error('Jumlah melebihi sisa tagihan.');
  await db.add('pembayaran', { tgl: today_(), id: p.id, jumlah, metode: p.metode, ref: str_(p.ref, 60), oleh: u.nama });
  return { ok: true };
};

actions.simpanRapor = async (db, u, p) => {
  needStaf_(u);
  const periode = str_(p.periode, 40);
  if (!periode) throw new Error('Isi periode rapor.');
  const mulai = dparse_(p.mulai), akhir = dparse_(p.akhir);
  if (akhir < mulai) throw new Error('Tanggal akhir sebelum tanggal mulai.');
  const sk = (p.s || []).map(Number);
  if (sk.length !== 7 || sk.some(x => !(x >= 0 && x <= 100))) throw new Error('Semua nilai harus 0 sampai 100.');
  const [atlet, rapor] = await Promise.all([db.all('atlet'), db.all('rapor')]);
  if (!atlet.some(a => a.nia === p.nia)) throw new Error('NIA tidak ditemukan.');
  const o = { periode, mulai, akhir, nia: p.nia, s: sk, pelatih: u.peran === 'Pelatih' ? u.nama : str_(p.pelatih || u.nama, 80), catatan: str_(p.catatan, 400), target: str_(p.target, 200) };
  const ada = rapor.find(r => r.periode === periode && r.nia === p.nia);
  if (ada) await db.set('rapor', ada, o); else await db.add('rapor', Object.assign({ id: nextId('R-', rapor, 'id', 3).make(1) }, o));
  return { ok: true };
};

actions.ubahLevel = async (db, u, p) => {
  needStaf_(u);
  const lv = Number(p.level);
  if (!(lv >= 1 && lv <= 5) || lv % 1 !== 0) throw new Error('Level harus 1 sampai 5.');
  const [atlet, level] = await Promise.all([db.all('atlet'), db.all('level')]);
  const a = atlet.find(x => x.nia === p.nia);
  if (!a) throw new Error('Atlet tidak ditemukan.');
  const sub = lv === 1 ? String(a.sub || '') : '';
  const l = level.find(x => Number(x.n) === lv), coach = l ? String(l.pelatih || '').split(';')[0].trim() : '';
  const pel = CFG.PELATIH_SUB[sub] || coach;
  const patch = { level: lv }; if (lv !== 1) patch.sub = ''; if (pel) patch.pel = pel;
  await db.set('atlet', a, patch);
  return { ok: true };
};

actions.ubahSub = async (db, u, p) => {
  needStaf_(u);
  const sub = str_(p.sub, 40);
  if (sub !== '' && CFG.SUB_KELAS.indexOf(sub) < 0) throw new Error('Sub-kelas tidak dikenal.');
  const a = (await db.all('atlet')).find(x => x.nia === p.nia);
  if (!a) throw new Error('Atlet tidak ditemukan.');
  if (sub !== '' && Number(a.level) !== 1) throw new Error('Sub-kelas Tukik hanya untuk atlet Level 1.');
  const patch = { sub }; if (CFG.PELATIH_SUB[sub]) patch.pel = CFG.PELATIH_SUB[sub];
  await db.set('atlet', a, patch);
  return { ok: true };
};

actions.terbitSertifikat = async (db, u, p) => {
  needStaf_(u);
  const jenis = ['Kenaikan Level', 'Prestasi Lomba', 'Partisipasi', 'Penghargaan Khusus'];
  if (jenis.indexOf(p.jenis) < 0) throw new Error('Jenis sertifikat tidak valid.');
  const judul = str_(p.judul, 1000), ket = str_(p.ket, 250), t1 = str_(p.ttd1, 80), t2 = str_(p.ttd2, 80);
  if (judul.length < 3 || judul.length > 100) throw new Error('Judul sertifikat 3 sampai 100 karakter.');
  const tgl = dparse_(p.tgl);
  const [atlet, sert] = await Promise.all([db.all('atlet'), db.all('sertifikat')]);
  if (!atlet.some(a => a.nia === p.nia)) throw new Error('NIA tidak ditemukan.');
  const yr = tgl.slice(0, 4), no = nextId('SRT/' + yr + '/', sert, 'no', 3).make(1);
  await db.add('sertifikat', { no, tgl, nia: p.nia, jenis: p.jenis, judul, ket, ttd1: t1, ttd2: t2, status: 'Terbit', oleh: u.nama });
  return { no };
};

actions.cabutSertifikat = async (db, u, p) => {
  if (u.peran !== 'Administrator') throw new Error('Hanya administrator yang dapat mencabut sertifikat.');
  const s = (await db.all('sertifikat')).find(x => x.no === p.no);
  if (!s) throw new Error('Sertifikat tidak ditemukan.');
  await db.set('sertifikat', s, { status: 'Dicabut' });
  return { ok: true };
};

// ---------- Kelas privat ----------
function privWaktu_(p) {
  if (!/^\d\d:\d\d$/.test(String(p.mulai))) throw new Error('Jam mulai tidak valid.');
  const dur = Number(p.durasi);
  if ([30, 45, 60, 90, 120].indexOf(dur) < 0) throw new Error('Durasi tidak valid.');
  const a = mnt_(p.mulai), b = a + dur;
  if (a > 1439 || b >= 1440) throw new Error('Jam melewati tengah malam.');
  const f = m => ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2);
  return { a: f(a), b: f(b) };
}
async function privBentrok_(db, tgl, pel, a, b, exceptId) {
  const hari = hariDari_(dparse_(tgl));
  const [jadwal, privat] = await Promise.all([db.all('jadwal'), db.all('privat')]);
  for (const j of jadwal) if (j.hari === hari && j.pel === pel && j.mulai < b && j.selesai > a) return 'Bentrok dengan jadwal latihan ' + j.mulai + ' – ' + j.selesai + '.';
  for (const r of privat) if (r.id !== exceptId && r.status === 'Disetujui' && r.pel === pel && r.tgl === tgl && r.mulai < b && r.selesai > a) return 'Bentrok dengan kelas privat lain pukul ' + r.mulai + ' – ' + r.selesai + '.';
  return '';
}
async function pelatihValid_(db, nama) { return (await db.all('akun')).some(a => a.peran === 'Pelatih' && a.nama === nama); }
async function privTulis_(db, o) {
  const rows = await db.all('privat'), id = nextId('KP-', rows, 'id', 3).make(1);
  await db.add('privat', { id, tgl: dparse_(o.tgl), mulai: o.a, selesai: o.b, nia: o.nia, pel: o.pel, lokasi: o.lokasi, tarif: o.tarif, status: o.status, bayar: 'Belum bayar', catatan: o.catatan, oleh: o.oleh });
  return id;
}

actions.ajukanPrivat = async (db, u, p) => {
  if (u.peran !== 'Atlet') throw new Error('Hanya atlet yang dapat mengajukan kelas privat.');
  if (!(await pelatihValid_(db, p.pel))) throw new Error('Pelatih tidak ditemukan.');
  if (dparse_(p.tgl) < today_()) throw new Error('Tanggal tidak boleh sudah lewat.');
  const w = privWaktu_(p), [privat, atlet] = await Promise.all([db.all('privat'), db.all('atlet')]);
  if (privat.filter(r => r.nia === u.nia && r.status === 'Diajukan').length >= 3) throw new Error('Maksimal 3 pengajuan yang masih menunggu.');
  const a = atlet.find(x => x.nia === u.nia), nama = a ? a.nama : u.nama;
  const id = await privTulis_(db, { tgl: p.tgl, a: w.a, b: w.b, nia: u.nia, pel: p.pel, lokasi: CFG.LOKASI_PRIVAT, tarif: CFG.TARIF_PRIVAT, status: 'Diajukan', catatan: str_(p.catatan, 200), oleh: nama });
  return { id };
};

actions.batalPrivat = async (db, u, p) => {
  if (u.peran !== 'Atlet') throw new Error('Tidak diizinkan.');
  const r = (await db.all('privat')).find(x => x.id === p.id);
  if (!r || r.nia !== u.nia) throw new Error('Kelas privat tidak ditemukan.');
  if (['Diajukan', 'Disetujui'].indexOf(r.status) < 0) throw new Error('Kelas privat ini tidak bisa dibatalkan.');
  await db.set('privat', r, { status: 'Dibatalkan' });
  return { ok: true };
};

actions.jadwalkanPrivat = async (db, u, p) => {
  needStaf_(u);
  if (!(await pelatihValid_(db, p.pel))) throw new Error('Pelatih tidak ditemukan.');
  if (!(await db.all('atlet')).some(a => a.nia === p.nia)) throw new Error('NIA tidak ditemukan.');
  const tarif = Number(p.tarif);
  if (!(tarif >= 0) || tarif > 10000000) throw new Error('Tarif tidak valid.');
  const w = privWaktu_(p), bentrok = await privBentrok_(db, p.tgl, p.pel, w.a, w.b, '');
  if (bentrok) throw new Error(bentrok);
  const id = await privTulis_(db, { tgl: p.tgl, a: w.a, b: w.b, nia: p.nia, pel: p.pel, lokasi: str_(p.lokasi || CFG.LOKASI_PRIVAT, 80), tarif, status: 'Disetujui', catatan: '', oleh: u.nama });
  return { id };
};

actions.statusPrivat = async (db, u, p) => {
  needStaf_(u);
  const ok = { Diajukan: ['Disetujui', 'Ditolak'], Disetujui: ['Selesai', 'Dibatalkan'] };
  const r = (await db.all('privat')).find(x => x.id === p.id);
  if (!r) throw new Error('Kelas privat tidak ditemukan.');
  if (!ok[r.status] || ok[r.status].indexOf(p.status) < 0) throw new Error('Perubahan status tidak diizinkan.');
  if (p.status === 'Disetujui') { const b = await privBentrok_(db, r.tgl, r.pel, r.mulai, r.selesai, r.id); if (b) throw new Error(b); }
  await db.set('privat', r, { status: p.status });
  return { ok: true };
};

actions.bayarPrivat = async (db, u, p) => {
  needAdminSaja_(u);
  const r = (await db.all('privat')).find(x => x.id === p.id);
  if (!r) throw new Error('Kelas privat tidak ditemukan.');
  if (['Dibatalkan', 'Ditolak'].indexOf(r.status) >= 0) throw new Error('Kelas privat ini tidak dikenai biaya.');
  await db.set('privat', r, { bayar: 'Lunas' });
  return { ok: true };
};

// ---------- Perkembangan, berita ----------
actions.catatWaktu = async (db, u, p) => {
  needStaf_(u, 'Hanya pelatih dan administrator yang dapat mencatat waktu.');
  const jenis = p.jenis || 'Standar', N = NOMOR[jenis];
  if (!N) throw new Error('Jenis nomor tidak valid.');
  if (N.gaya.indexOf(p.gaya) < 0) throw new Error('Gaya ini tidak ada pada nomor ' + jenis + '.');
  const jarak = Number(p.jarak);
  if (N.jarak.indexOf(jarak) < 0) throw new Error('Jarak ' + jarak + ' m tidak ada pada nomor ' + jenis + '.');
  const detik = Number(p.detik);
  if (!(detik >= 5 && detik <= 3600)) throw new Error('Waktu tidak masuk akal (5 detik sampai 60 menit).');
  const tgl = dparse_(p.tgl);
  if (tgl > today_()) throw new Error('Tanggal tidak boleh di masa depan.');
  const [atlet, perk] = await Promise.all([db.all('atlet'), db.all('perkembangan')]);
  if (!atlet.some(a => a.nia === p.nia)) throw new Error('NIA tidak ditemukan.');
  await db.add('perkembangan', { id: nextId('PK-', perk, 'id', 4).make(1), tgl, nia: p.nia, gaya: p.gaya, jarak, detik: Math.round(detik * 100) / 100, catatan: str_(p.catatan, 120), oleh: u.nama, jenis });
  return { ok: true };
};

actions.tulisKesimpulan = async (db, u, p) => {
  needStaf_(u, 'Hanya pelatih dan administrator yang dapat menulis kesimpulan.');
  const kes = str_(p.kesimpulan, 600), saran = str_(p.saran, 600);
  if (!kes && !saran) throw new Error('Isi kesimpulan atau saran.');
  const [atlet, rows] = await Promise.all([db.all('atlet'), db.all('catatanPerk')]);
  if (!atlet.some(a => a.nia === p.nia)) throw new Error('NIA tidak ditemukan.');
  await db.add('catatanPerk', { id: nextId('CP-', rows, 'id', 4).make(1), tgl: today_(), nia: p.nia, kes, saran, oleh: u.nama });
  return { ok: true };
};

actions.postBerita = async (db, u, p) => {
  needStaf_(u, 'Hanya pelatih dan administrator yang dapat memposting berita.');
  if (['Juara', 'Ucapan Selamat', 'Pengumuman'].indexOf(p.kat) < 0) throw new Error('Kategori tidak valid.');
  const judul = str_(p.judul, 120);
  if (judul.length < 3) throw new Error('Judul minimal 3 karakter.');
  const rank = String(p.rank || '');
  if (rank !== '' && ['1', '2', '3'].indexOf(rank) < 0) throw new Error('Peringkat harus 1, 2, atau 3.');
  if (p.kat === 'Juara' && !rank) throw new Error('Isi peringkat juara.');
  const tgl = dparse_(p.tgl);
  const poster = p.poster ? await simpanFile_(db, 'poster', p.poster, 1800000, 'poster_' + today_()) : '';
  const rows = await db.all('berita');
  await db.add('berita', { id: nextId('BR-', rows, 'id', 3).make(1), tgl, judul, kat: p.kat, atlet: str_(p.atlet, 150), kej: str_(p.kej, 150), nomor: str_(p.nomor, 80), rank, hasil: str_(p.hasil, 40), ucapan: str_(p.ucapan, 500), poster, status: 'Tayang', oleh: u.nama });
  return { ok: true };
};

actions.statusBerita = async (db, u, p) => {
  needStaf_(u);
  if (['Tayang', 'Disembunyikan'].indexOf(p.status) < 0) throw new Error('Status tidak valid.');
  const b = (await db.all('berita')).find(x => x.id === p.id);
  if (!b) throw new Error('Berita tidak ditemukan.');
  await db.set('berita', b, { status: p.status });
  return { ok: true };
};

module.exports = { route, hashSandi, cekSandi, CFG, today_, actions };
