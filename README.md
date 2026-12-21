# DUITKU — Fullstack Personal Finance App (Firebase Auth + cPanel MySQL API)

Aplikasi manajemen keuangan pribadi full-stack yang menggunakan **Firebase Authentication** sebagai sistem autentikasi pengguna dan **MySQL cPanel** (`mkversem_database-duitku`) sebagai satu-satunya database utama melalui REST API backend (`https://api-duitku.mkverse.my.id/api`).

---

## 🔐 Arsitektur Autentikasi & API Backend

1. **Firebase Authentication (`peaceful-velocity-sv0ns`)**:
   - Registrasi Email & Kata Sandi (`createUserWithEmailAndPassword`) + verifikasi email (`sendEmailVerification`).
   - Akun email/password yang belum memverifikasi email diblokir otomatis dari dashboard hingga klik tautan verifikasi.
   - Login Google Sign-In (`signInWithPopup`).
   - Reset kata sandi (`sendPasswordResetEmail`, `verifyPasswordResetCode`, `confirmPasswordReset` pada `/reset-password`).
   - Session listener (`onAuthStateChanged`) dengan identitas pengguna berupa **Firebase UID (`VARCHAR`)**.
2. **REST API MySQL cPanel (`https://api-duitku.mkverse.my.id/api`)**:
   - Seluruh request CRUD di `src/services/db.ts` dikirim melalui `src/lib/api.ts` dengan header `Authorization: Bearer <Firebase_ID_Token>`.
   - Pengecekan status API & koneksi database MySQL dilakukan lewat `GET /health.php` pada `AuthScreen.tsx` dan `SettingsView.tsx`.

---

## ⚙️ Variabel Lingkungan (Environment Variables)

Salin `.env.example` menjadi `.env` untuk pengembangan lokal:

- `VITE_API_BASE_URL`: Base URL REST API PHP cPanel (default: `https://api-duitku.mkverse.my.id/api`).

---

## 🏃 Menjalankan Aplikasi Secara Lokal

```bash
bun install --frozen-lockfile
bun run dev
```

Akses aplikasi di `http://localhost:3000`.
