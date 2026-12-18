'use strict';
/** Lapisan data MongoDB. Koneksi dipakai ulang antar pemanggilan fungsi Vercel. */
const { MongoClient } = require('mongodb');
let cached = global.__kbscMongo;

async function getDb() {
  if (!cached) {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI belum diatur di Vercel.');
    const client = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000 });
    cached = global.__kbscMongo = client.connect().then(c => c.db(process.env.MONGODB_DB || 'kbsc'));
  }
  const d = await cached;
  return {
    all: n => d.collection(n).find({}).toArray(),
    add: (n, doc) => d.collection(n).insertOne(Object.assign({}, doc)),
    set: (n, doc, patch) => d.collection(n).updateOne({ _id: doc._id }, { $set: patch }),
    getKV: async k => d.collection('kv').findOne({ _id: k }),
    putKV: (k, v) => d.collection('kv').replaceOne({ _id: k }, Object.assign({ _id: k }, v, { exp: v.exp }), { upsert: true }),
    delKV: k => d.collection('kv').deleteOne({ _id: k }),
    bersihKV: () => d.collection('kv').deleteMany({ exp: { $lt: Date.now() } }),
    replace: async (n, docs) => { const c = d.collection(n); await c.deleteMany({}); if (docs.length) await c.insertMany(docs.map(x => Object.assign({}, x))); },
    raw: d
  };
}
module.exports = { getDb };
