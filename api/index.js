'use strict';
const { getDb } = require('./_db');
const { route } = require('./_core');

function ambilBody(req) {
  let b = req.body;
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') b = JSON.parse(b || '{}');
  return b || {};
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const f = req.query && req.query.f;
      if (f) { // hanya poster berita yang boleh dibuka lewat tautan
        if (!/^[0-9a-f]{24}$/.test(String(f))) { res.status(404).end(); return; }
        const db = await getDb();
        const doc = await db.raw.collection('files').findOne({ fid: f, kind: 'poster' });
        if (!doc) { res.status(404).end(); return; }
        res.setHeader('Content-Type', doc.type || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.status(200).send(Buffer.from(doc.data, 'base64'));
        return;
      }
      res.status(200).json({ ok: true, data: 'API Kemala Bhayangkari Swimming Club aktif' });
      return;
    }
    if (req.method !== 'POST') { res.status(405).json({ ok: false, error: 'Metode tidak didukung.' }); return; }
    const p = ambilBody(req), db = await getDb();
    res.status(200).json({ ok: true, data: await route(db, p) });
  } catch (err) {
    const pesan = String((err && err.message) || err);
    // kesalahan teknis (database, dll.) tidak dibocorkan ke pengguna
    const aman = /^(Username|Terlalu|Sesi|Akun|Aksi|Hanya|Tidak|Format|Nama|Pilih|Isi|Nomor|Usia|Alasan|Status|Jumlah|Metode|Tagihan|Pendaftaran|Atlet|NIA|Level|Sub|Periode|Nominal|Semua|Tanggal|Jenis|Gaya|Jarak|Waktu|Judul|Kategori|Peringkat|Berita|Sertifikat|Kelas|Pelatih|Maksimal|Jam|Durasi|Bentrok|Data|Daftar|Foto|Poster|Anda|Check|Perubahan|Tarif)/.test(pesan);
    res.status(200).json({ ok: false, error: aman ? pesan : 'Terjadi kesalahan di server. Coba lagi.' });
    if (!aman) console.error(err);
  }
};
