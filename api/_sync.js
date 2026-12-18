'use strict';
/** Jembatan MongoDB <-> Google Sheets. Hanya bisa diakses dengan kunci rahasia (SYNC_KEY). */
const crypto = require('crypto');
const { hashSandi, CFG } = require('./_core');

const FIELDS = {
  atlet: ['nia', 'nama', 'lp', 'lahir', 'status', 'pel', 'gaya', 'gabung', 'hp', 'level', 'tempat', 'agama', 'nik', 'sub'],
  akun: ['id', 'peran', 'nia', 'username', 'nama', 'status', 'wajib', 'sandi_baru'],
  level: ['n', 'nama', 'fokus', 'materi', 'kriteria', 'jarak', 'frek', 'usia', 'pelatih'],
  program: ['id', 'kelas', 'urut', 'blok', 'deskripsi', 'jarak'],
  jadwal: ['id', 'hari', 'sesi', 'mulai', 'selesai', 'lokasi', 'kel', 'pel', 'prog'],
  kejuaraan: ['id', 'nama', 'tingkat', 'mulai', 'selesai', 'lokasi', 'pen', 'batas', 'biaya', 'kelas', 'kontak', 'ket', 'waktu', 'daftar'],
  spp: ['id', 'periode', 'nia', 'nominal', 'tempo', 'catatan'],
  pembayaran: ['tgl', 'id', 'jumlah', 'metode', 'ref', 'oleh'],
  pendaftaran: ['id', 'tgl', 'nama', 'lp', 'lahir', 'ortu', 'hp', 'alamat', 'status', 'nia', 'catatan', 'oleh'],
  rapor: ['id', 'periode', 'mulai', 'akhir', 'nia', 's', 'pelatih', 'catatan', 'target'],
  sertifikat: ['no', 'tgl', 'nia', 'jenis', 'judul', 'ket', 'ttd1', 'ttd2', 'status', 'oleh'],
  privat: ['id', 'tgl', 'mulai', 'selesai', 'nia', 'pel', 'lokasi', 'tarif', 'status', 'bayar', 'catatan', 'oleh'],
  perkembangan: ['id', 'tgl', 'nia', 'gaya', 'jarak', 'detik', 'catatan', 'oleh', 'jenis'],
  catatanPerk: ['id', 'tgl', 'nia', 'kes', 'saran', 'oleh'],
  berita: ['id', 'tgl', 'judul', 'kat', 'atlet', 'kej', 'nomor', 'rank', 'hasil', 'ucapan', 'poster', 'status', 'oleh'],
  absensi: ['ts', 'nia', 'status', 'alasan', 'sumber'],
  absensiPelatih: ['ts', 'user', 'status', 'alasan', 'sumber', 'out', 'foto'],
  prestasi: ['tgl', 'kej', 'nia', 'gaya', 'nomor', 'sec', 'rank']
};
const NUM = { atlet: ['level'], level: ['n', 'jarak'], program: ['urut', 'jarak'], kejuaraan: ['biaya'], spp: ['nominal'], pembayaran: ['jumlah'], privat: ['tarif'], perkembangan: ['jarak', 'detik'], prestasi: ['nomor', 'sec', 'rank'] };
const TGL = { atlet: ['lahir', 'gabung'], kejuaraan: ['mulai', 'selesai', 'batas'], spp: ['tempo'], pembayaran: ['tgl'], pendaftaran: ['tgl', 'lahir'], rapor: ['mulai', 'akhir'], sertifikat: ['tgl'], privat: ['tgl'], perkembangan: ['tgl'], catatanPerk: ['tgl'], berita: ['tgl'], prestasi: ['tgl'] };
const JAM = { jadwal: ['mulai', 'selesai'], privat: ['mulai', 'selesai'], absensiPelatih: ['out'] };
const KUNCI = { atlet: 'nia', akun: 'id', level: 'n', jadwal: 'id', kejuaraan: 'id', spp: 'id', pendaftaran: 'id', rapor: 'id', sertifikat: 'no', privat: 'id', perkembangan: 'id', catatanPerk: 'id', berita: 'id' };

const tglNorm = v => {
  v = String(v == null ? '' : v).trim(); if (!v) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v); if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v); if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  throw new Error('Tanggal "' + v + '" tidak dikenali (pakai YYYY-MM-DD).');
};
const jamNorm = v => {
  v = String(v == null ? '' : v).trim(); if (!v) return '';
  const m = /^(\d{1,2})[:.](\d{2})/.exec(v); if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('Jam "' + v + '" tidak dikenali (pakai HH:mm).');
  return ('0' + m[1]).slice(-2) + ':' + m[2];
};

/** dokumen Mongo -> baris datar untuk sheet */
function keBaris(col, d) {
  const o = {};
  FIELDS[col].forEach(f => {
    if (f === 'sandi_baru') { o[f] = ''; return; }
    let v = d[f];
    if (Array.isArray(v)) v = v.join(';');
    else if (typeof v === 'boolean') v = v ? 'Ya' : 'Tidak';
    o[f] = v == null ? '' : v;
  });
  return o;
}
/** baris sheet -> dokumen Mongo (dengan pengecekan) */
function keDokumen(col, r, i) {
  const d = {}, num = NUM[col] || [], tgl = TGL[col] || [], jam = JAM[col] || [];
  try {
    FIELDS[col].forEach(f => {
      if (f === 'sandi_baru') return;
      let v = r[f]; v = v == null ? '' : v;
      if (num.indexOf(f) >= 0) { v = String(v).trim().replace(',', '.'); if (v === '') v = 0; else if (isNaN(Number(v))) throw new Error('Kolom ' + f + ' harus angka'); else v = Number(v); }
      else if (tgl.indexOf(f) >= 0) v = tglNorm(v);
      else if (jam.indexOf(f) >= 0) v = jamNorm(v);
      else if (col === 'rapor' && f === 's') { v = String(v).split(/[;,]/).map(x => x.trim()).filter(Boolean).map(Number); if (v.length !== 7 || v.some(x => !(x >= 0 && x <= 100))) throw new Error('Kolom s harus 7 nilai 0-100 dipisah titik koma'); }
      else if (col === 'akun' && f === 'wajib') v = /^(ya|true|1)$/i.test(String(v).trim());
      else v = String(v).trim();
      d[f] = v;
    });
  } catch (e) { throw new Error('Baris ' + (i + 2) + ' tab DB_' + col + ': ' + e.message); }
  return d;
}

async function tangani(db, { method, query, body, key, env }) {
  const kunci = env.SYNC_KEY || '';
  if (kunci.length < 16) throw new Error('SYNC_KEY belum diatur di Vercel (minimal 16 karakter).');
  const a = Buffer.from(String(key || '')), b = Buffer.from(kunci);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { const e = new Error('Kunci sinkron salah.'); e.status = 401; throw e; }

  if (method === 'GET') {
    if (query.list) return { koleksi: Object.keys(FIELDS), fields: FIELDS };
    const col = String(query.col || '');
    if (!FIELDS[col]) throw new Error('Koleksi tidak dikenal.');
    const rows = (await db.all(col)).map(d => keBaris(col, d));
    return { col, fields: FIELDS[col], rows };
  }
  if (method !== 'POST') throw new Error('Metode tidak didukung.');
  const col = String(body.col || '');
  if (!FIELDS[col]) throw new Error('Koleksi tidak dikenal.');
  const rows = body.rows;
  if (!Array.isArray(rows) || rows.length > 5000) throw new Error('Data baris tidak valid.');
  const lama = await db.all(col);
  if (!rows.length && lama.length && !body.kosongkan) throw new Error('Tab kosong, tapi database berisi ' + lama.length + ' baris. Dibatalkan agar data tidak terhapus tidak sengaja.');
  const baru = rows.map((r, i) => keDokumen(col, r, i));
  const kk = KUNCI[col];
  if (kk) { const s = {}; baru.forEach((d, i) => { const k = String(d[kk]); if (k === '' || k === '0' && col !== 'level') throw new Error('Baris ' + (i + 2) + ' tab DB_' + col + ': kolom ' + kk + ' kosong'); if (s[k]) throw new Error('Baris ' + (i + 2) + ' tab DB_' + col + ': ' + kk + ' "' + k + '" ganda'); s[k] = 1; }); }
  if (col === 'akun') {
    const peta = {}; lama.forEach(l => { peta[l.id] = l; });
    baru.forEach((d, i) => {
      const sb = String(rows[i].sandi_baru == null ? '' : rows[i].sandi_baru).trim(), l = peta[d.id];
      if (sb) { if (sb.length < 6) throw new Error('Baris ' + (i + 2) + ' tab DB_akun: sandi_baru minimal 6 karakter'); d.sandi = hashSandi(sb); }
      else d.sandi = l ? l.sandi : hashSandi(CFG.SANDI_AWAL);
      d.loginTerakhir = l ? l.loginTerakhir || '' : '';
      if (['Administrator', 'Pelatih', 'Atlet'].indexOf(d.peran) < 0) throw new Error('Baris ' + (i + 2) + ' tab DB_akun: peran harus Administrator, Pelatih, atau Atlet');
    });
    if (!baru.some(d => d.peran === 'Administrator' && d.status === 'Aktif')) throw new Error('Harus ada minimal satu Administrator aktif.');
  }
  if (col === 'atlet') { // NIK dan kolom lain yang tidak ada di sheet tidak ikut hilang
    const peta = {}; lama.forEach(l => { peta[l.nia] = l; });
    baru.forEach(d => { const l = peta[d.nia]; if (l) Object.keys(l).forEach(k => { if (k !== '_id' && !(k in d)) d[k] = l[k]; }); });
  }
  await db.replace(col, baru);
  return { col, disimpan: baru.length, sebelumnya: lama.length };
}
module.exports = { tangani, FIELDS };
