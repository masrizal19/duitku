import {
  Account,
  Bill,
  Category,
  Debt,
  DebtPayment,
  Profile,
  Transaction,
  UserSettings,
} from '../types';
import { normalizeAndSortWallets } from '../utils/walletBalance';
import { dbService, InitProfileOptions } from './db';

export interface AuthIdentitySnapshot {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  emailVerified?: boolean;
}

export interface FinancialSnapshot {
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  debts: Debt[];
  debtPayments: DebtPayment[];
  bills: Bill[];
  updatedAt?: string;
}

export interface ProfileSyncResult {
  profile: Profile;
  synced: boolean;
  error: string | null;
}

export interface SnapshotSyncResult extends FinancialSnapshot {
  synced: boolean;
  error: string | null;
}

const DEFAULT_SETTINGS: UserSettings = { notif: 1, kunci: 0, ringkas: 1, tgt: 1 };

function profileCacheKey(uid: string): string {
  return `dk_profile_cache_${uid}`;
}

function snapshotCacheKey(uid: string): string {
  return `dk_data_cache_${uid}`;
}

function readLocalSettings(uid: string): UserSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SETTINGS };
  try {
    const raw = window.localStorage.getItem(`dk_prefs_${uid}`);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      notif: parsed?.notif ?? DEFAULT_SETTINGS.notif,
      kunci: parsed?.kunci ?? DEFAULT_SETTINGS.kunci,
      ringkas: parsed?.ringkas ?? DEFAULT_SETTINGS.ringkas,
      tgt: parsed?.tgt ?? DEFAULT_SETTINGS.tgt,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function readCachedProfile(uid: string): Profile | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(profileCacheKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Profile> | null;
    if (!parsed || typeof parsed !== 'object') return null;

    const cleanName = String(parsed.full_name || parsed.name || '').trim();
    const cleanEmail = String(parsed.email || '').trim().toLowerCase();
    const avatar = parsed.avatar_url ?? parsed.avatar ?? null;

    return {
      id: parsed.id || uid,
      full_name: cleanName || (cleanEmail ? cleanEmail.split('@')[0] : 'Pengguna DUITKU'),
      email: cleanEmail,
      avatar_url: avatar,
      created_at: parsed.created_at,
      updated_at: parsed.updated_at,
      name: cleanName || (cleanEmail ? cleanEmail.split('@')[0] : 'Pengguna DUITKU'),
      avatar,
      settings: parsed.settings || readLocalSettings(uid),
    };
  } catch {
    return null;
  }
}

export function writeCachedProfile(uid: string, profile: Profile): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(profileCacheKey(uid), JSON.stringify(profile));
  } catch {
    // Abaikan jika localStorage penuh / diblokir
  }
}

export function buildFallbackProfile(authUser: AuthIdentitySnapshot): Profile {
  const cached = readCachedProfile(authUser.uid);
  const resolvedEmail = (authUser.email || cached?.email || '').trim().toLowerCase();
  const resolvedName = (
    cached?.full_name ||
    cached?.name ||
    authUser.displayName ||
    (resolvedEmail ? resolvedEmail.split('@')[0] : '') ||
    'Pengguna DUITKU'
  ).trim();
  const resolvedAvatar = cached?.avatar_url ?? cached?.avatar ?? authUser.photoURL ?? null;

  return {
    id: authUser.uid,
    full_name: resolvedName,
    email: resolvedEmail,
    avatar_url: resolvedAvatar,
    created_at: cached?.created_at,
    updated_at: cached?.updated_at,
    name: resolvedName,
    avatar: resolvedAvatar,
    settings: readLocalSettings(authUser.uid),
  };
}

export function readCachedSnapshot(uid: string): FinancialSnapshot | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(snapshotCacheKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FinancialSnapshot> | null;
    if (!parsed || typeof parsed !== 'object') return null;

    return {
      accounts: normalizeAndSortWallets(Array.isArray(parsed.accounts) ? parsed.accounts : []),
      categories: Array.isArray(parsed.categories) ? parsed.categories : [],
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      debts: Array.isArray(parsed.debts) ? parsed.debts : [],
      debtPayments: Array.isArray(parsed.debtPayments) ? parsed.debtPayments : [],
      bills: Array.isArray(parsed.bills) ? parsed.bills : [],
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

export function writeCachedSnapshot(uid: string, snapshot: FinancialSnapshot): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const payload: FinancialSnapshot = {
      accounts: Array.isArray(snapshot.accounts) ? snapshot.accounts : [],
      categories: Array.isArray(snapshot.categories) ? snapshot.categories : [],
      transactions: Array.isArray(snapshot.transactions) ? snapshot.transactions : [],
      debts: Array.isArray(snapshot.debts) ? snapshot.debts : [],
      debtPayments: Array.isArray(snapshot.debtPayments) ? snapshot.debtPayments : [],
      bills: Array.isArray(snapshot.bills) ? snapshot.bills : [],
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(snapshotCacheKey(uid), JSON.stringify(payload));
  } catch {
    // Abaikan jika localStorage penuh / diblokir
  }
}

export async function syncProfileWithFallback(
  authUser: AuthIdentitySnapshot,
  options?: InitProfileOptions
): Promise<ProfileSyncResult> {
  try {
    const profile = await dbService.initUserProfile(
      authUser.uid,
      authUser.email,
      authUser.displayName,
      authUser.photoURL,
      options
    );
    writeCachedProfile(authUser.uid, profile);
    return {
      profile,
      synced: true,
      error: null,
    };
  } catch (err: any) {
    return {
      profile: buildFallbackProfile(authUser),
      synced: false,
      error: String(err?.message || 'Sinkronisasi akun tertunda.'),
    };
  }
}

export async function loadFinancialSnapshotWithFallback(
  uid: string
): Promise<SnapshotSyncResult> {
  const cached = readCachedSnapshot(uid);

  const results = await Promise.allSettled([
    dbService.getAccounts(uid),
    dbService.getCategories(uid),
    dbService.getTransactions(uid),
    dbService.getDebts(uid),
    dbService.getDebtPayments(uid),
    dbService.getBills(uid),
  ]);

  const [accsRes, catsRes, txsRes, dbtsRes, dpmtsRes, bllsRes] = results;

  const accounts =
    accsRes.status === 'fulfilled'
      ? normalizeAndSortWallets(Array.isArray(accsRes.value) ? accsRes.value : [])
      : cached?.accounts || [];
  const categories =
    catsRes.status === 'fulfilled'
      ? Array.isArray(catsRes.value)
        ? catsRes.value
        : []
      : cached?.categories || [];
  const transactions =
    txsRes.status === 'fulfilled'
      ? Array.isArray(txsRes.value)
        ? txsRes.value
        : []
      : cached?.transactions || [];
  const debts =
    dbtsRes.status === 'fulfilled'
      ? Array.isArray(dbtsRes.value)
        ? dbtsRes.value
        : []
      : cached?.debts || [];
  const debtPayments =
    dpmtsRes.status === 'fulfilled'
      ? Array.isArray(dpmtsRes.value)
        ? dpmtsRes.value
        : []
      : cached?.debtPayments || [];
  const bills =
    bllsRes.status === 'fulfilled'
      ? Array.isArray(bllsRes.value)
        ? bllsRes.value
        : []
      : cached?.bills || [];

  const anyFulfilled = results.some((r) => r.status === 'fulfilled');
  const firstRejected = results.find(
    (r): r is PromiseRejectedResult => r.status === 'rejected'
  );

  if (anyFulfilled) {
    writeCachedSnapshot(uid, {
      accounts,
      categories,
      transactions,
      debts,
      debtPayments,
      bills,
    });
  }

  return {
    accounts,
    categories,
    transactions,
    debts,
    debtPayments,
    bills,
    synced: !firstRejected,
    error: firstRejected
      ? String((firstRejected.reason as any)?.message || 'Sebagian data belum tersinkronisasi.')
      : null,
  };
}

export function mapFirebaseAuthError(err: unknown): {
  message: string;
  unverified?: boolean;
} {
  const e = (err && typeof err === 'object' ? err : {}) as {
    code?: string;
    message?: string;
  };
  const code = String(e.code || '').trim();
  const raw = String(e.message || 'Terjadi kesalahan autentikasi.');

  if (
    code === 'auth/email-not-verified' ||
    raw.toLowerCase().includes('belum diverifikasi')
  ) {
    return {
      message:
        'Email Anda belum diverifikasi. Silakan buka kotak masuk email Anda (termasuk folder Spam) dan klik tautan verifikasi terlebih dahulu.',
      unverified: true,
    };
  }

  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-login-credentials'
  ) {
    return {
      message:
        'Email atau kata sandi tidak cocok. Periksa kembali atau gunakan fitur Lupa Kata Sandi.',
    };
  }

  if (code === 'auth/invalid-email') {
    return { message: 'Format alamat email tidak valid.' };
  }

  if (code === 'auth/email-already-in-use') {
    return {
      message: 'Email ini sudah terdaftar. Silakan masuk menggunakan akun tersebut.',
    };
  }

  if (code === 'auth/weak-password') {
    return { message: 'Kata sandi terlalu lemah. Gunakan minimal 6 karakter.' };
  }

  if (code === 'auth/too-many-requests') {
    return {
      message:
        'Terlalu banyak percobaan. Silakan tunggu beberapa saat sebelum mencoba lagi.',
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      message:
        'Koneksi jaringan terputus saat menghubungi layanan autentikasi. Periksa internet Anda lalu coba lagi.',
    };
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return { message: 'Login Google dibatalkan sebelum proses selesai.' };
  }

  if (code === 'auth/popup-blocked') {
    return {
      message:
        'Popup masuk Google diblokir oleh browser. Izinkan jendela popup untuk situs ini lalu coba lagi.',
    };
  }

  if (code === 'auth/unauthorized-domain') {
    const currentHost =
      typeof window !== 'undefined' && window.location.hostname
        ? window.location.hostname
        : 'domain ini';
    return {
      message: `Domain "${currentHost}" belum terdaftar di Firebase Authorized Domains (Authentication > Settings).`,
    };
  }

  if (code === 'auth/operation-not-allowed') {
    return {
      message:
        'Metode autentikasi ini belum diaktifkan di Firebase Console > Authentication > Sign-in method.',
    };
  }

  if (code === 'auth/user-disabled') {
    return {
      message: 'Akun ini sedang dinonaktifkan. Hubungi pengelola untuk bantuan.',
    };
  }

  if (code === 'auth/invalid-api-key' || code === 'auth/app-not-authorized') {
    return {
      message:
        'Konfigurasi autentikasi aplikasi tidak valid atau belum diizinkan untuk domain ini.',
    };
  }

  return { message: raw };
}
