-- =========================================================================
-- DUITKU - Non-Destructive Migration: Supabase auth.users UUID -> Firebase UID (TEXT)
-- Aman dijalankan berulang (idempoten) tanpa menghapus data transaksi / user yang sudah ada.
-- Jalankan skrip ini di Supabase Dashboard > SQL Editor.
-- =========================================================================

BEGIN;

-- 1. Fungsi helper RLS untuk mengekstrak Firebase UID dari JWT Third-Party Auth
CREATE OR REPLACE FUNCTION public.firebase_uid()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(auth.jwt() ->> 'sub', ''),
    NULLIF(auth.jwt() ->> 'user_id', '')
  );
$$;

-- 2. Hapus trigger Supabase auth.users lama (autentikasi kini melalui Firebase Auth)
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

-- 3. Hapus seluruh RLS policy pada 8 tabel DUITKU sebelum mengubah tipe kolom uuid -> text
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'profiles',
        'wallets',
        'categories',
        'transactions',
        'debts',
        'debt_payments',
        'bills',
        'budgets'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, pol.tablename);
  END LOOP;
END $$;

-- 4. Hapus seluruh Foreign Key yang mengarah ke auth.users atau profiles.id agar alter column ke TEXT berhasil
DO $$
DECLARE
  fk record;
BEGIN
  FOR fk IN
    SELECT
      con.conname AS constraint_name,
      rel.relname AS table_name
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_class ref ON ref.oid = con.confrelid
    JOIN pg_namespace ref_nsp ON ref_nsp.oid = ref.relnamespace
    WHERE con.contype = 'f'
      AND nsp.nspname = 'public'
      AND rel.relname IN (
        'profiles',
        'wallets',
        'categories',
        'transactions',
        'debts',
        'debt_payments',
        'bills',
        'budgets'
      )
      AND (
        (ref_nsp.nspname = 'auth' AND ref.relname = 'users')
        OR (ref_nsp.nspname = 'public' AND ref.relname = 'profiles')
      )
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I;', fk.table_name, fk.constraint_name);
  END LOOP;
END $$;

-- 5. Pastikan tabel profiles memiliki kolom full_name, avatar_url, email, created_at, updated_at
--    dan migrasi data lama dari kolom name / avatar tanpa menghapus data apa pun
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'name'
  ) THEN
    EXECUTE 'ALTER TABLE public.profiles ALTER COLUMN name DROP NOT NULL;';
    EXECUTE 'UPDATE public.profiles SET full_name = COALESCE(full_name, name) WHERE full_name IS NULL AND name IS NOT NULL;';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'avatar'
  ) THEN
    EXECUTE 'UPDATE public.profiles SET avatar_url = COALESCE(avatar_url, avatar) WHERE avatar_url IS NULL AND avatar IS NOT NULL;';
  END IF;
END $$;

-- 6. Ubah tipe profiles.id dan seluruh user_id menjadi TEXT (non-destruktif dengan USING col::text)
DO $$
DECLARE
  t text;
  col_type text;
BEGIN
  -- profiles.id
  SELECT data_type INTO col_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'id';

  IF col_type IS NOT NULL AND col_type <> 'text' THEN
    ALTER TABLE public.profiles ALTER COLUMN id TYPE text USING id::text;
  END IF;

  -- user_id pada tabel-tabel keuangan
  FOREACH t IN ARRAY ARRAY['wallets', 'categories', 'transactions', 'debts', 'debt_payments', 'bills', 'budgets']
  LOOP
    SELECT data_type INTO col_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = t AND column_name = 'user_id';

    IF col_type IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN user_id DROP DEFAULT;', t);
      IF col_type <> 'text' THEN
        EXECUTE format('ALTER TABLE public.%I ALTER COLUMN user_id TYPE text USING user_id::text;', t);
      END IF;
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN user_id SET DEFAULT public.firebase_uid();', t);
    END IF;
  END LOOP;
END $$;

-- 7. Aktifkan RLS & pasang kembali seluruh policy berbasis Firebase UID (TO authenticated)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.debt_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;

-- PROFILES
CREATE POLICY "Users can view own profile" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = public.firebase_uid());

CREATE POLICY "Users can insert own profile" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = public.firebase_uid());

CREATE POLICY "Users can update own profile" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = public.firebase_uid())
  WITH CHECK (id = public.firebase_uid());

-- WALLETS
CREATE POLICY "Users can manage own wallets" ON public.wallets
  FOR ALL TO authenticated
  USING (user_id = public.firebase_uid())
  WITH CHECK (user_id = public.firebase_uid());

-- CATEGORIES
CREATE POLICY "Users can manage own categories" ON public.categories
  FOR ALL TO authenticated
  USING (user_id = public.firebase_uid())
  WITH CHECK (user_id = public.firebase_uid());

-- TRANSACTIONS
CREATE POLICY "Users can manage own transactions" ON public.transactions
  FOR ALL TO authenticated
  USING (user_id = public.firebase_uid())
  WITH CHECK (user_id = public.firebase_uid());

-- DEBTS
CREATE POLICY "Users can manage own debts" ON public.debts
  FOR ALL TO authenticated
  USING (user_id = public.firebase_uid())
  WITH CHECK (user_id = public.firebase_uid());

-- DEBT PAYMENTS
CREATE POLICY "Users can manage own debt payments" ON public.debt_payments
  FOR ALL TO authenticated
  USING (user_id = public.firebase_uid())
  WITH CHECK (user_id = public.firebase_uid());

-- BILLS
CREATE POLICY "Users can manage own bills" ON public.bills
  FOR ALL TO authenticated
  USING (user_id = public.firebase_uid())
  WITH CHECK (user_id = public.firebase_uid());

-- BUDGETS
CREATE POLICY "Users can manage own budgets" ON public.budgets
  FOR ALL TO authenticated
  USING (user_id = public.firebase_uid())
  WITH CHECK (user_id = public.firebase_uid());

COMMIT;
