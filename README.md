# DUITKU — Fullstack Personal Finance App (Firebase Auth + Supabase PostgreSQL)

Aplikasi manajemen keuangan pribadi full-stack yang menggunakan **Firebase Authentication** sebagai sistem autentikasi pengguna dan **Supabase PostgreSQL** sebagai satu-satunya database transaksi melalui **Supabase Third-Party Authentication** serta **Row-Level Security (RLS)**.

> **Catatan Arsitektur**: Cloud Firestore **tidak digunakan** untuk menyimpan data keuangan DUITKU. Seluruh data (`profiles`, `wallets`, `categories`, `transactions`, `debts`, `debt_payments`, `bills`, `budgets`) tersimpan di Supabase PostgreSQL.

---

## 🔐 Arsitektur Autentikasi & Database

1. **Firebase Authentication (`peaceful-velocity-sv0ns`)**:
   - Registrasi Email & Kata Sandi (`createUserWithEmailAndPassword`) + verifikasi email (`sendEmailVerification`).
   - Akun email/password yang belum memverifikasi email diblokir otomatis dari dashboard hingga klik tautan verifikasi.
   - Login Google Sign-In (`signInWithPopup`).
   - Reset kata sandi (`sendPasswordResetEmail`, `verifyPasswordResetCode`, `confirmPasswordReset` pada `/reset-password`).
   - Session listener (`onAuthStateChanged`) dengan identitas pengguna berupa **Firebase UID (`TEXT`)**.
2. **Supabase PostgreSQL + Third-Party Auth**:
   - Supabase JS SDK mengirim JWT Firebase melalui opsi `accessToken: () => auth.currentUser?.getIdToken() ?? null`.
   - RLS di PostgreSQL menggunakan fungsi `public.firebase_uid()` (`auth.jwt() ->> 'sub'`) karena Firebase UID berbentuk string alfanumerik (`TEXT`), bukan UUID.
   - Supabase mewajibkan JWT Firebase memiliki custom claim `{ "role": "authenticated" }`, yang disediakan oleh backend `/api/auth/sync-claims` (Express + `firebase-admin`) atau Firebase Auth Blocking Functions (`supabase/firebase-blocking-function.ts`).

---

## ⚙️ Variabel Lingkungan (Environment Variables)

Salin `.env.example` menjadi `.env` untuk pengembangan lokal:

### Frontend (Boleh diawali `VITE_`)
- `VITE_SUPABASE_URL`: URL project Supabase Anda (contoh: `https://xyzcompany.supabase.co`).
- `VITE_SUPABASE_ANON_KEY`: Publishable / Anon key Supabase.
- `VITE_FIREBASE_CLAIMS_API_URL` *(opsional)*: URL backend Express tempat endpoint `/api/auth/sync-claims` berjalan jika frontend di-host terpisah (misal GitHub Pages).

### Backend Server-Side Only (`server.ts` — **JANGAN PERNAH** diawali `VITE_`)
- `FIREBASE_PROJECT_ID`: ID project Firebase (`peaceful-velocity-sv0ns`).
- `FIREBASE_CLIENT_EMAIL`: Email service account Firebase Admin SDK.
- `FIREBASE_PRIVATE_KEY`: Private key service account Firebase Admin SDK.
- *(Alternatif)* `FIREBASE_SERVICE_ACCOUNT_JSON`: JSON service account dalam satu string.

> ⚠️ **PENTING**: Jangan pernah menaruh `SUPABASE_SERVICE_ROLE_KEY`, `FIREBASE_PRIVATE_KEY`, atau `FIREBASE_SERVICE_ACCOUNT_JSON` ke frontend atau variabel dengan awalan `VITE_`.

---

## 📋 Struktur Tabel Database Supabase (Firebase UID)

Skema lengkap tersedia di `supabase/schema.sql`, serta skrip migrasi non-destruktif dari `auth.users` UUID ke Firebase UID `TEXT` tersedia di `supabase/migrations/20261113_firebase_uid_migration.sql`:

1. **`profiles`**: `id` (`text` PK = Firebase UID), `email`, `full_name`, `avatar_url`, `created_at`, `updated_at`
2. **`wallets`**: `id` (`uuid` PK), `user_id` (`text`, default `public.firebase_uid()`), `name`, `type` (`Bank`, `E-Wallet`, `Tunai`), `note`, `initial_balance`, `is_priority`
3. **`categories`**: `id` (`uuid` PK), `user_id` (`text`), `name`, `type` (`in`, `out`), `budget`, `icon`
4. **`transactions`**: `id` (`uuid` PK), `user_id` (`text`), `wallet_id` (`uuid`), `category_name`, `type` (`in`, `out`), `amount`, `title`, `date`, `time`, `receipt_url`, `debt_id`
5. **`debts`**: `id` (`uuid` PK), `user_id` (`text`), `person`, `note`, `amount`, `type` (`utang`, `piutang`), `due_date`, `is_paid`
6. **`debt_payments`**: `id` (`uuid` PK), `user_id` (`text`), `debt_id` (`uuid`), `wallet_id` (`uuid`), `amount`, `payment_date`, `note`, `transaction_id`
7. **`bills`**: `id` (`uuid` PK), `user_id` (`text`), `title`, `amount`, `due_date`, `is_paid`, `paid_at`
8. **`budgets`**: `id` (`uuid` PK), `user_id` (`text`), `category_name`, `month`, `amount`

---

## 🛠️ Langkah Setup Manual Firebase & Supabase (Wajib untuk Production)

### 1. Konfigurasi Firebase Console (`peaceful-velocity-sv0ns`)
1. Buka **Firebase Console** -> pilih project `peaceful-velocity-sv0ns`.
2. Masuk ke **Authentication** > **Sign-in method**:
   - Aktifkan provider **Email/Password**.
   - Aktifkan provider **Google** (isi support email).
3. Masuk ke **Authentication** > **Settings** > **Authorized domains**:
   - Tambahkan `duitku.mkverse.my.id` (dan `localhost` untuk development).
4. Untuk custom claim `role: 'authenticated'`:
   - **Opsi A (Express Server / Cloud Run)**: Unduh Service Account Key dari **Project Settings > Service accounts**, lalu pasang `FIREBASE_CLIENT_EMAIL` & `FIREBASE_PRIVATE_KEY` (atau `FIREBASE_SERVICE_ACCOUNT_JSON`) pada environment server `server.ts`.
   - **Opsi B (Static GitHub Pages / Serverless)**: Gunakan **Firebase Auth Blocking Functions** (`beforeUserCreated` & `beforeUserSignedIn`) menggunakan referensi di `supabase/firebase-blocking-function.ts`.

### 2. Konfigurasi Supabase Dashboard
1. Masuk ke **Authentication** > **Sign In / Providers** (atau **Third-Party Auth**).
2. Klik **Add provider** -> pilih **Firebase Auth**.
3. Masukkan Firebase Project ID: `peaceful-velocity-sv0ns` lalu simpan.
4. Buka **SQL Editor**:
   - Jika database **sudah memiliki tabel & data lama**, jalankan seluruh isi `supabase/migrations/20261113_firebase_uid_migration.sql` (non-destruktif, tidak menghapus data lama).
   - Jika database **masih kosong**, jalankan seluruh isi `supabase/schema.sql`.

---

## 🏃 Menjalankan Aplikasi Secara Lokal

```bash
bun install --frozen-lockfile
bun run dev
```
Akses aplikasi di `http://localhost:3000`. Endpoint status backend tersedia di `GET /api/status`, dan sinkronisasi custom claim tersedia di `POST /api/auth/sync-claims`.

---

## ⚙️ Sistem CI/CD & Deployment (GitHub Actions -> GitHub Pages)

Repositori `masrizal19/duitku` dilengkapi 4 workflow di `.github/workflows/`:

| Workflow | File | Trigger | Tujuan |
| :--- | :--- | :--- | :--- |
| **CI Validation** | `.github/workflows/ci.yml` | `push` & `pull_request` ke `main` | Type checking (`tsc --noEmit`), build production, verifikasi `dist/`. |
| **Web Deployment** | `.github/workflows/deploy-web.yml` | `push` ke `main`, `workflow_dispatch` | Build menggunakan Bun & deploy ke GitHub Pages (`duitku.mkverse.my.id`). |
| **Android Build** | `.github/workflows/build-android.yml` | `push` (`android/**`), `workflow_dispatch` | Build APK/AAB menggunakan Capacitor & Gradle. |
| **Release Publisher** | `.github/workflows/release.yml` | `push` tag `v*.*.*`, `workflow_dispatch` | Buat GitHub Release + artefak bundle. |

### GitHub Repository Secrets Wajib
Buka **Settings > Secrets and variables > Actions**:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- *(Opsional untuk Android)* `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
