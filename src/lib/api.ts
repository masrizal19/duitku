import { User } from 'firebase/auth';
import { auth } from './firebase';

const DEFAULT_API_BASE_URL = 'https://api-duitku.mkverse.my.id/api';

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

function isVerifiedFirebaseUser(user: User): boolean {
  if (user.emailVerified) return true;
  return !user.providerData.some((p) => p.providerId === 'password');
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  requireAuth?: boolean;
  expectedUid?: string;
}

export async function getVerifiedFirebaseSession(expectedUid?: string): Promise<User> {
  const currentUser = auth?.currentUser;

  if (!currentUser?.uid) {
    throw new Error('Sesi Firebase Authentication tidak ditemukan. Silakan masuk terlebih dahulu.');
  }

  if (!isVerifiedFirebaseUser(currentUser)) {
    throw new Error('Email akun Anda belum diverifikasi. Verifikasi email terlebih dahulu.');
  }

  if (expectedUid && expectedUid !== currentUser.uid) {
    throw new Error('Identitas pengguna tidak cocok dengan sesi autentikasi aktif.');
  }

  return currentUser;
}

export async function apiRequest<T>(
  endpoint: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  if (!isApiConfigured) {
    throw new Error(apiConfigError || 'API backend belum dikonfigurasi.');
  }

  const { body, requireAuth = true, expectedUid, headers: customHeaders, ...rest } = options;

  const headers = new Headers(customHeaders);
  headers.set('Accept', 'application/json');

  if (requireAuth) {
    const user = await getVerifiedFirebaseSession(expectedUid);
    const idToken = await user.getIdToken();
    headers.set('Authorization', `Bearer ${idToken}`);
  } else if (auth?.currentUser) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      headers.set('Authorization', `Bearer ${idToken}`);
    } catch {
      // Abaikan jika endpoint publik tidak memerlukan token
    }
  }

  let serializedBody: BodyInit | undefined;
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    serializedBody = typeof body === 'string' ? body : JSON.stringify(body);
  }

  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const response = await fetch(`${API_BASE_URL}${normalizedPath}`, {
    ...rest,
    headers,
    body: serializedBody,
  });

  const rawText = await response.text();
  let parsed: any = null;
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

  if (!response.ok || parsed?.ok === false) {
    const errMsg =
      parsed?.message ||
      parsed?.error ||
      `Permintaan API gagal (${response.status} ${response.statusText})`;
    throw new Error(errMsg);
  }

  if (parsed && typeof parsed === 'object' && 'data' in parsed && parsed.data !== undefined) {
    return parsed.data as T;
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

    if (auth?.currentUser) {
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

    const data = await res.json().catch(() => null);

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
        'API & MySQL cPanel terhubung (mkversem_database-duitku)',
    };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || 'Tidak dapat menjangkau server API (/health.php).',
    };
  }
}
