// DUITKU - Firebase Authentication Service
// Seluruh autentikasi menggunakan Firebase Auth, terintegrasi ke Supabase Third-Party Auth

import {
  User,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail as firebaseSendPasswordResetEmail,
  verifyPasswordResetCode,
  confirmPasswordReset,
  updatePassword as firebaseUpdatePassword,
  updateProfile as firebaseUpdateProfile,
  signOut as firebaseSignOut,
  onAuthStateChanged,
} from 'firebase/auth';
import { auth, getFirebaseAuth, googleProvider } from '../lib/firebase';

export interface AuthUserInfo {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  emailVerified: boolean;
}

export interface SignUpResult {
  user: AuthUserInfo;
  requiresEmailConfirmation: boolean;
}

export interface SignInResult {
  user: AuthUserInfo;
}

function getAppBaseUrl(): string {
  const configuredAppUrl = (import.meta.env.VITE_APP_URL || '').trim().replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    if (window.location.hostname === 'duitku.mkverse.my.id') {
      return 'https://duitku.mkverse.my.id';
    }
    return window.location.origin;
  }
  return configuredAppUrl || 'https://duitku.mkverse.my.id';
}

export function isPasswordUser(user: User): boolean {
  return user.providerData.some((p) => p.providerId === 'password');
}

export function isUserVerifiedForAccess(user: User): boolean {
  if (user.emailVerified) return true;
  // Akun email/password wajib verifikasi email terlebih dahulu
  return !isPasswordUser(user);
}

export function isPasswordRecoveryUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const normalizedPath = window.location.pathname.replace(/\/+$/, '');
  const searchParams = new URLSearchParams(window.location.search);
  const mode = searchParams.get('mode');
  const oobCode = searchParams.get('oobCode');

  return (
    normalizedPath === '/reset-password' ||
    (mode === 'resetPassword' && Boolean(oobCode))
  );
}

function mapFirebaseUser(user: User): AuthUserInfo {
  const email = (user.email || '').trim().toLowerCase();
  const displayName =
    user.displayName ||
    (email ? email.split('@')[0] : 'Pengguna DUITKU');

  return {
    uid: user.uid,
    email,
    displayName: String(displayName).trim(),
    photoURL: user.photoURL || null,
    emailVerified: user.emailVerified,
  };
}

function getClaimsSyncEndpoint(): string | null {
  const explicitUrl = (import.meta.env.VITE_FIREBASE_CLAIMS_API_URL || '').trim().replace(/\/+$/, '');
  if (explicitUrl) {
    return `${explicitUrl}/api/auth/sync-claims`;
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    // Ketika berjalan bersama Express server (localhost atau Cloud Run / Node host)
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app')) {
      return '/api/auth/sync-claims';
    }
  }
  return null;
}

/**
 * Memastikan Firebase ID Token memiliki custom claim { role: 'authenticated' }
 * yang diperlukan oleh Supabase Third-Party Authentication & RLS.
 */
export async function ensureAuthenticatedRoleClaim(user: User): Promise<void> {
  const tokenResult = await user.getIdTokenResult();
  if (tokenResult.claims?.role === 'authenticated') {
    return;
  }

  const endpoint = getClaimsSyncEndpoint();
  if (!endpoint) {
    return;
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenResult.token}`,
        'Content-Type': 'application/json',
      },
    });

    if (res.ok) {
      const payload = await res.json().catch(() => null);
      if (payload?.ok) {
        // Force refresh token agar custom claim { role: 'authenticated' } langsung aktif di JWT
        await user.getIdToken(true);
      }
    }
  } catch {
    // Jika backend claims endpoint tidak terjangkau pada static host, lanjutkan dengan token saat ini
  }
}

export const authService = {
  // Sign in dengan Google via Firebase signInWithPopup
  async signInWithGoogle(): Promise<SignInResult> {
    const firebaseAuth = getFirebaseAuth();
    const credential = await signInWithPopup(firebaseAuth, googleProvider);
    await ensureAuthenticatedRoleClaim(credential.user);

    return {
      user: mapFirebaseUser(credential.user),
    };
  },

  // Sign in dengan Email & Password via Firebase Auth (blokir jika email belum diverifikasi)
  async signInWithEmail(email: string, password: string): Promise<SignInResult> {
    const firebaseAuth = getFirebaseAuth();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !password) {
      throw new Error('Isi email dan kata sandi.');
    }

    const credential = await signInWithEmailAndPassword(firebaseAuth, cleanEmail, password);
    await credential.user.reload();

    if (!isUserVerifiedForAccess(credential.user)) {
      await firebaseSignOut(firebaseAuth);
      const err: any = new Error(
        'Email Anda belum diverifikasi. Silakan buka kotak masuk email Anda (termasuk folder Spam) dan klik tautan verifikasi sebelum masuk.'
      );
      err.code = 'auth/email-not-verified';
      throw err;
    }

    await ensureAuthenticatedRoleClaim(credential.user);

    return {
      user: mapFirebaseUser(credential.user),
    };
  },

  // Sign up dengan Email, Password, Nama Lengkap & sendEmailVerification
  async signUpWithEmail(name: string, email: string, password: string): Promise<SignUpResult> {
    const firebaseAuth = getFirebaseAuth();
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();

    if (!cleanName) {
      throw new Error('Isi nama lengkap Anda.');
    }
    if (!cleanEmail) {
      throw new Error('Isi alamat email yang valid.');
    }
    if (password.length < 6) {
      throw new Error('Kata sandi minimal 6 karakter.');
    }

    const credential = await createUserWithEmailAndPassword(firebaseAuth, cleanEmail, password);
    await firebaseUpdateProfile(credential.user, {
      displayName: cleanName,
    });

    await sendEmailVerification(credential.user, {
      url: getAppBaseUrl(),
    });

    const mappedUser = mapFirebaseUser(credential.user);

    // Keluarkan sesi sementara agar akun yang belum diverifikasi tidak dapat masuk ke dashboard
    if (!credential.user.emailVerified) {
      await firebaseSignOut(firebaseAuth);
    }

    return {
      user: {
        ...mappedUser,
        displayName: cleanName,
      },
      requiresEmailConfirmation: !mappedUser.emailVerified,
    };
  },

  // Kirim ulang email verifikasi untuk akun yang belum terverifikasi
  async resendVerificationEmail(email: string, password: string): Promise<void> {
    const firebaseAuth = getFirebaseAuth();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !password) {
      throw new Error('Isi email dan kata sandi Anda untuk mengirim ulang verifikasi.');
    }

    const credential = await signInWithEmailAndPassword(firebaseAuth, cleanEmail, password);
    await credential.user.reload();

    if (credential.user.emailVerified) {
      return;
    }

    await sendEmailVerification(credential.user, {
      url: getAppBaseUrl(),
    });
    await firebaseSignOut(firebaseAuth);
  },

  // Kirim email reset kata sandi via Firebase sendPasswordResetEmail
  async sendPasswordResetEmail(email: string): Promise<void> {
    const firebaseAuth = getFirebaseAuth();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Masukkan alamat email yang valid.');
    }

    const redirectBase =
      typeof window !== 'undefined' && window.location.hostname === 'localhost'
        ? `${window.location.origin}/reset-password`
        : 'https://duitku.mkverse.my.id/reset-password';

    await firebaseSendPasswordResetEmail(firebaseAuth, cleanEmail, {
      url: redirectBase,
    });
  },

  // Validasi oobCode reset password Firebase
  async verifyResetPasswordCode(oobCode: string): Promise<string> {
    const firebaseAuth = getFirebaseAuth();
    return await verifyPasswordResetCode(firebaseAuth, oobCode);
  },

  // Konfirmasi password baru menggunakan oobCode dari tautan email Firebase
  async confirmResetPassword(oobCode: string, newPassword: string): Promise<void> {
    const firebaseAuth = getFirebaseAuth();
    if (!newPassword || newPassword.length < 6) {
      throw new Error('Kata sandi baru minimal 6 karakter.');
    }
    await confirmPasswordReset(firebaseAuth, oobCode, newPassword);
  },

  // Perbarui password pengguna yang sedang login
  async updatePassword(newPassword: string): Promise<void> {
    const firebaseAuth = getFirebaseAuth();
    const currentUser = firebaseAuth.currentUser;
    if (!currentUser) {
      throw new Error('Sesi pemulihan tidak ditemukan atau sudah kedaluwarsa.');
    }
    if (!newPassword || newPassword.length < 6) {
      throw new Error('Kata sandi baru minimal 6 karakter.');
    }
    await firebaseUpdatePassword(currentUser, newPassword);
  },

  // Update metadata nama / avatar pengguna di Firebase Auth
  async updateUserProfile(displayName: string, photoURL?: string | null): Promise<void> {
    const firebaseAuth = getFirebaseAuth();
    const currentUser = firebaseAuth.currentUser;
    if (!currentUser) {
      throw new Error('Sesi autentikasi berakhir. Silakan masuk kembali.');
    }

    await firebaseUpdateProfile(currentUser, {
      displayName: displayName.trim(),
      ...(photoURL !== undefined ? { photoURL } : {}),
    });
  },

  // Logout pengguna dari Firebase Auth
  async signOut(): Promise<void> {
    const firebaseAuth = getFirebaseAuth();
    await firebaseSignOut(firebaseAuth);
  },

  // Auth State Listener menggunakan Firebase onAuthStateChanged
  onAuthStateChange(
    callback: (user: AuthUserInfo | null) => void,
    onPasswordRecovery?: () => void
  ): () => void {
    if (!auth) {
      callback(null);
      return () => {};
    }

    let isActive = true;
    let lastEmittedUid: string | null | undefined = undefined;

    const emitIfChanged = (userInfo: AuthUserInfo | null) => {
      if (!isActive) return;
      const nextUid = userInfo?.uid || null;
      if (lastEmittedUid === nextUid) {
        return;
      }
      lastEmittedUid = nextUid;
      callback(userInfo);
    };

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!isActive) return;

      if (isPasswordRecoveryUrl()) {
        onPasswordRecovery?.();
        return;
      }

      if (!firebaseUser) {
        emitIfChanged(null);
        return;
      }

      if (!isUserVerifiedForAccess(firebaseUser)) {
        emitIfChanged(null);
        return;
      }

      await ensureAuthenticatedRoleClaim(firebaseUser);
      if (!isActive) return;

      emitIfChanged(mapFirebaseUser(firebaseUser));
    });

    return () => {
      isActive = false;
      unsubscribe();
    };
  },
};
