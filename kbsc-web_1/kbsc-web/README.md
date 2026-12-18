# Kemala Bhayangkari Swimming Club - Web + API (Vercel + MongoDB Atlas)

Isi paket ini: index.html (aplikasi), folder api/ (server), package.json.

## Cara pasang
1. Jalankan migrasi data dulu (lihat paket "kbsc-migrasi", sekali saja).
2. Unggah SEMUA isi paket ini ke repositori GitHub Anda (timpa index.html lama).
   Folder api/ harus ikut terunggah (seret foldernya ke halaman GitHub "Add file > Upload files").
3. Di Vercel: Project > Settings > Environment Variables, tambahkan
   - Name : MONGODB_URI
   - Value: mongodb+srv://USERNAME:PASSWORD@kbsc.nmh6kqd.mongodb.net
   - Name : SYNC_KEY  (teks acak minimal 16 karakter, untuk sinkron Google Sheets)
   lalu Save, kemudian Deployments > titik tiga > Redeploy.
4. Di MongoDB Atlas > Network Access, pastikan ada 0.0.0.0/0 (Vercel memakai alamat IP yang berganti-ganti).
5. Buka https://kemala-bhayangkari-swimming-club.vercel.app/api . Yang benar tampil:
   {"ok":true,"data":"API Kemala Bhayangkari Swimming Club aktif"}
6. Login dari HP: khamami / Kbsc123456

JANGAN menaruh kata sandi database di index.html atau di GitHub. Hanya di Environment Variable Vercel.
