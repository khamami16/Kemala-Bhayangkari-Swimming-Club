'use strict';
const { getDb } = require('./_db');
const { tangani } = require('./_sync');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    let b = req.body; if (Buffer.isBuffer(b)) b = b.toString('utf8'); if (typeof b === 'string') b = JSON.parse(b || '{}');
    const db = await getDb();
    const data = await tangani(db, { method: req.method, query: req.query || {}, body: b || {}, key: req.headers['x-sync-key'], env: process.env });
    res.status(200).json({ ok: true, data });
  } catch (e) {
    res.status(e.status || 200).json({ ok: false, error: String(e.message || e) });
  }
};
