# Soal Test Karyawan

Website admin dan client untuk test calon karyawan. Backend memakai Node.js + Express, database MySQL, dan frontend SPA vanilla JavaScript agar perpindahan halaman/soal tidak reload browser.

## Fitur

- Client memilih test, mengisi identitas, mengerjakan soal, menyimpan draft jawaban di browser, lalu submit.
- Client wajib memasukkan token 6 digit yang dibuat dari admin sebelum mulai test.
- Timer berjalan otomatis sesuai durasi test. Nilai tidak ditampilkan ke kandidat setelah submit.
- Admin login, membuat/mengubah test, section, soal, bobot, upload gambar opsional, config warna, opsi pilihan ganda, dan kunci jawaban.
- Admin dapat refresh token test, menambah akun admin, koreksi ulang skor jawaban, dan mengunduh hasil dalam PDF.
- Hasil pengerjaan tersimpan di MySQL dan dapat dilihat dari admin.
- Seed awal dibuat dari file Excel `STOP-FMHRD-01-03 SOAL TEST CALON KARYAWAN .xlsx`, termasuk aset gambar warna di `public/assets/excel`.

## Setup

1. Install dependency:

   ```bash
   npm install
   ```

   Jika PowerShell menolak `npm.ps1`, pakai:

   ```bash
   npm.cmd install
   ```

2. Buat file `.env` dari contoh:

   ```bash
   copy .env.example .env
   ```

3. Sesuaikan konfigurasi MySQL di `.env`, lalu buat schema dan seed:

   ```bash
   npm run db:check
   npm run db:init
   ```

4. Jalankan server:

   ```bash
   npm run dev
   ```

   Script development menjalankan `node server.js` tanpa watcher otomatis. Untuk lokal, isi `.env`:

   ```env
   NODE_ENV=development
   ```

5. Buka halaman sesuai kebutuhan:

   - Client: `http://localhost:3000/client`
   - Admin: `http://localhost:3000/admin`

Admin awal dibuat otomatis saat server pertama kali jalan:

- Email: `admin@test.local`
- Password: `admin123`

Ubah nilai `ADMIN_EMAIL` dan `ADMIN_PASSWORD` di `.env` sebelum start pertama jika ingin kredensial lain.

Token client untuk mulai test dapat dilihat dan di-refresh dari halaman admin.

## Deploy cPanel

Di cPanel gunakan mode production dan jalankan aplikasi melalui `server.js`.

1. Upload project ke hosting.
2. Buat database MySQL dan user dari cPanel.
3. Isi `.env` production:

   ```env
   NODE_ENV=production
   PORT=3000
   DB_HOST=localhost
   DB_PORT=3306
   DB_USER=nama_user_cpanel
   DB_PASSWORD="password_database"
   DB_NAME=nama_database_cpanel
   SESSION_SECRET=isi-string-random-panjang
   RATE_LIMIT_API_MAX=120
   RATE_LIMIT_AUTH_MAX=10
   RATE_LIMIT_ANSWER_MAX=10
   ENABLE_LEGACY_AUTOSAVE=0
   ```

4. Di fitur **Setup Node.js App** cPanel:
   - Application mode: `Production`
   - Application root: folder project
   - Application startup file: `server.js`
   - Passenger log file: sesuaikan kebutuhan
5. Jalankan `npm install` dari menu Node.js cPanel atau terminal.
6. Jalankan `npm run db:check` untuk memastikan `.env` dan koneksi database benar.
7. Jalankan sekali `npm run db:init` untuk membuat tabel dan seed awal.
8. Start/restart aplikasi dari cPanel.

Command production adalah:

```bash
npm start
```

Untuk cPanel tetap pakai `npm start` atau tombol Start/Restart dari **Setup Node.js App**.

Jika hosting sempat suspend karena request terlalu banyak:

- Pastikan file terbaru sudah ter-upload, terutama `server.js`, `public/app.js`, `public/client.html`, dan `public/styles.css`.
- Pastikan `.env` production berisi `NODE_ENV=production` dan `ENABLE_LEGACY_AUTOSAVE=0`.
- Restart Node App dari cPanel setelah upload.
- Minta hosting menghapus/mereset cache jika masih melayani `app.js` lama.
- Kandidat perlu refresh halaman setelah deploy. Script baru menyimpan jawaban di browser dulu dan hanya mengirim jawaban saat `Kumpulkan`.
