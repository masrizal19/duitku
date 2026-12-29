import { User } from 'firebase/auth';
import { auth } from './firebase';

const DEFAULT_API_BASE_URL = 'https://api-duitku.mkverse.my.id/api';

export const API_TOKEN_STORAGE_KEY = 'duitku_api_token';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL
)
  .trim()
  .replace(/\/+$/, '');

const hasValidApiUrl =
  Boolean(API_BASE_URL) &&
  /^https?:\/\//i.test(API_BASE_URL) &&
  !API_BASE_URL.includes('placeholder');

export const isApiConfigured = hasValidApiUrl;

export const apiConfigError: string | null = isApiConfigured
  ? null
  : 'Konfigurasi VITE_API_BASE_URL tidak valid. Pastikan mengarah ke endpoint API backend (misal https://api-duitku.mkverse.my.id/api).';

export function getStoredApiToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const token = window.sessionStorage.getItem(API_TOKEN_STORAGE_KEY)?.trim();
    return token || null;
  } catch {
    return null;
  }
}

export function setStoredApiToken(token: string | null | undefined): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = (token || '').trim();
    if (clean) {
      window.sessionStorage.setItem(API_TOKEN_STORAGE_KEY, clean);
    } else {
      window.sessionStorage.removeItem(API_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
}

export function clearStoredApiToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(API_TOKEN_STORAGE_KEY);
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
}

export function unwrapApiArray<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) {
    return payload as T[];
  }
  if (payload && typeof payload === 'object' && 'data' in payload) {
    const inner = (payload as { data?: unknown }).data;
    if (Array.isArray(inner)) {
      return inner as T[];
    }
  }
  return [];
}

function isVerifiedFirebaseUser(user: User): boolean {
  if (user.emailVerified) return true;
  return !user.providerData.some((p) => p.providerId === 'password');
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  requireAuth?: boolean;
  expectedUid?: string;
  allowUnverified?: boolean;
  preferFirebaseToken?: boolean;
  bearerToken?: string;
  returnRaw?: boolean;
}

export async function getVerifiedFirebaseSession(
  expectedUid?: string,
  allowUnverified = false
): Promise<User> {
  const currentUser = auth?.currentUser;

  if (!currentUser?.uid) {
    throw new Error('Sesi Firebase Authentication tidak ditemukan. Silakan masuk terlebih dahulu.');
  }

  if (!allowUnverified && !isVerifiedFirebaseUser(currentUser)) {
    throw new Error('Email akun Anda belum diverifikasi. Verifikasi email terlebih dahulu.');
  }

  if (expectedUid && expectedUid !== currentUser.uid) {
    throw new Error('Identitas pengguna tidak cocok dengan sesi autentikasi aktif.');
  }

  return currentUser;
}

async function resolveBearerToken(options: {
  requireAuth: boolean;
  expectedUid?: string;
  allowUnverified?: boolean;
  preferFirebaseToken?: boolean;
  explicitToken?: string;
}): Promise<{ token: string | null; usedStoredToken: boolean }> {
  if (options.explicitToken) {
    return { token: options.explicitToken, usedStoredToken: false };
  }

  const storedToken = getStoredApiToken();

  if (options.requireAuth) {
    if (!options.preferFirebaseToken && storedToken && !options.expectedUid) {
      return { token: storedToken, usedStoredToken: true };
    }

    const currentUser = auth?.currentUser;
    if (currentUser?.uid) {
      const user = await getVerifiedFirebaseSession(options.expectedUid, options.allowUnverified);
      if (!options.preferFirebaseToken && storedToken) {
        return { token: storedToken, usedStoredToken: true };
      }
      const idToken = await user.getIdToken();
      return { token: idToken, usedStoredToken: false };
    }

    if (storedToken) {
      return { token: storedToken, usedStoredToken: true };
    }

    throw new Error('Sesi Firebase Authentication tidak ditemukan. Silakan masuk terlebih dahulu.');
  }

  if (options.preferFirebaseToken && auth?.currentUser) {
    try {
      return { token: await auth.currentUser.getIdToken(), usedStoredToken: false };
    } catch {
      return { token: storedToken, usedStoredToken: Boolean(storedToken) };
    }
  }

  if (storedToken) {
    return { token: storedToken, usedStoredToken: true };
  }

  if (auth?.currentUser) {
    try {
      return { token: await auth.currentUser.getIdToken(), usedStoredToken: false };
    } catch {
      return { token: null, usedStoredToken: false };
    }
  }

  return { token: null, usedStoredToken: false };
}

export async function apiRequest<T>(
  endpoint: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  if (!isApiConfigured) {
    throw new Error(apiConfigError || 'API backend belum dikonfigurasi.');
  }

  const {
    body,
    requireAuth = true,
    expectedUid,
    allowUnverified = false,
    preferFirebaseToken = false,
    bearerToken: explicitToken,
    returnRaw = false,
    headers: customHeaders,
    ...rest
  } = options;

  const headers = new Headers(customHeaders);
  headers.set('Accept', 'application/json');

  const resolved = await resolveBearerToken({
    requireAuth,
    expectedUid,
    allowUnverified,
    preferFirebaseToken,
    explicitToken,
  });

  if (resolved.token) {
    headers.set('Authorization', `Bearer ${resolved.token}`);
  }

  let serializedBody: BodyInit | undefined;
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    serializedBody = typeof body === 'string' ? body : JSON.stringify(body);
  }

  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${API_BASE_URL}${normalizedPath}`;

  let response = await fetch(url, {
    ...rest,
    headers,
    body: serializedBody,
  });

  // Jika duitku_api_token di sessionStorage kedaluwarsa, bersihkan dan coba ulang sekali dengan Firebase ID Token segar
  if (response.status === 401 && resolved.usedStoredToken && auth?.currentUser) {
    clearStoredApiToken();
    try {
      const freshToken = await auth.currentUser.getIdToken(true);
      headers.set('Authorization', `Bearer ${freshToken}`);
      response = await fetch(url, {
        ...rest,
        headers,
        body: serializedBody,
      });
    } catch {
      // Lanjutkan ke penanganan error standar di bawah
    }
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: Respons server API tidak valid.`);
      }
      throw new Error('Respons server API bukan JSON yang valid.');
    }
  }

  const envelope =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as { ok?: boolean; data?: unknown; message?: string; error?: string })
      : null;

  if (!response.ok || envelope?.ok === false) {
    const errMsg =
      envelope?.message ||
      envelope?.error ||
      `Permintaan API gagal (${response.status} ${response.statusText})`;
    const apiErr = new Error(errMsg) as Error & { status?: number };
    apiErr.status = response.status;
    throw apiErr;
  }

  if (returnRaw || Array.isArray(parsed)) {
    return parsed as T;
  }

  if (envelope && 'data' in envelope && envelope.data !== undefined) {
    return envelope.data as T;
  }

  return parsed as T;
}

export async function testApiConnection(): Promise<{ ok: boolean; message: string }> {
  if (!isApiConfigured) {
    return {
      ok: false,
      message: apiConfigError || 'VITE_API_BASE_URL belum dikonfigurasi.',
    };
  }

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    const storedToken = getStoredApiToken();
    if (storedToken) {
      headers.Authorization = `Bearer ${storedToken}`;
    } else if (auth?.currentUser) {
      try {
        const token = await auth.currentUser.getIdToken();
        headers.Authorization = `Bearer ${token}`;
      } catch {
        // Endpoint /health.php tetap bisa diakses tanpa token
      }
    }

    const res = await fetch(`${API_BASE_URL}/health.php`, {
      method: 'GET',
      headers,
      cache: 'no-store',
    });

    const payload = await res.json().catch(() => null);
    const data =
      payload && typeof payload === 'object' && 'data' in payload && payload.data && typeof payload.data === 'object'
        ? { ...payload, ...(payload.data as Record<string, unknown>) }
        : payload;

    if (!res.ok || data?.ok === false || data?.database === 'error' || data?.status === 'error') {
      return {
        ok: false,
        message:
          data?.message ||
          `Endpoint /health.php mengembalikan status HTTP ${res.status}.`,
      };
    }

    return {
      ok: true,
      message:
        data?.message ||
        'cPanel MySQL API terhubung (mkversem_database-duitku)',
    };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || 'Tidak dapat menjangkau server cPanel MySQL API (/health.php).',
    };
  }
}
