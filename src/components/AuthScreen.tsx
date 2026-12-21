import React, { useEffect, useState } from 'react';
import { authService } from '../services/auth';
import { isFirebaseConfigured, firebaseConfigError } from '../lib/firebase';
import { isApiConfigured, apiConfigError, testApiConnection } from '../lib/api';
import { Icon } from './Icon';

interface AuthScreenProps {
  onSuccess: (toastMsg: string) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onSuccess }) => {
  const [mode, setMode] = useState<'login' | 'daftar' | 'lupa'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [canResendVerification, setCanResendVerification] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [apiHealthy, setApiHealthy] = useState<boolean | null>(null);

  const isAppConfigured = isFirebaseConfigured && isApiConfigured;
  const configErrorMessage = !isFirebaseConfigured
    ? firebaseConfigError
    : !isApiConfigured
    ? apiConfigError
    : null;

  useEffect(() => {
    let active = true;
    if (!isApiConfigured) {
      setApiHealthy(false);
      return;
    }

    testApiConnection().then((res) => {
      if (!active) return;
      setApiHealthy(res.ok);
    });

    return () => {
      active = false;
    };
  }, []);

  const mapAuthError = (err: any): { message: string; unverified?: boolean } => {
    const code = err?.code || '';
    const raw = err?.message || 'Terjadi kesalahan autentikasi.';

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
        message: 'Terlalu banyak percobaan. Silakan tunggu beberapa saat sebelum mencoba lagi.',
      };
    }

    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return { message: 'Login Google dibatalkan sebelum proses selesai.' };
    }

    if (code === 'auth/popup-blocked') {
      return {
        message: 'Popup Google Sign-In diblokir browser. Izinkan popup lalu coba lagi.',
      };
    }

    if (code === 'auth/unauthorized-domain') {
      return {
        message:
          'Domain situs ini belum terdaftar di Firebase Authorized Domains (Authentication > Settings).',
      };
    }

    if (code === 'auth/operation-not-allowed') {
      return {
        message:
          'Metode autentikasi ini belum diaktifkan di Firebase Console > Authentication > Sign-in method.',
      };
    }

    return { message: raw };
  };

  const switchMode = (nextMode: 'login' | 'daftar' | 'lupa') => {
    setMode(nextMode);
    setError('');
    setNotice('');
    setShowPassword(false);
    setCanResendVerification(false);
  };

  const handleResendVerification = async () => {
    setError('');
    setNotice('');

    if (!isAppConfigured) {
      setError(configErrorMessage || 'Konfigurasi Firebase atau API backend belum lengkap.');
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Masukkan email dan kata sandi akun Anda untuk mengirim ulang verifikasi.');
      return;
    }

    setLoading(true);
    try {
      await authService.resendVerificationEmail(cleanEmail, password);
      setCanResendVerification(false);
      setNotice(
        `Tautan verifikasi baru telah dikirim ke ${cleanEmail}. Periksa kotak masuk (termasuk folder Spam), lalu klik tautan tersebut sebelum masuk.`
      );
    } catch (err: any) {
      const mapped = mapAuthError(err);
      setError(mapped.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setCanResendVerification(false);

    if (!isAppConfigured) {
      setError(
        configErrorMessage ||
          'Konfigurasi Firebase Auth atau API backend belum tersedia.'
      );
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Masukkan alamat email yang valid.');
      return;
    }

    if (mode === 'lupa') {
      setLoading(true);
      try {
        await authService.sendPasswordResetEmail(cleanEmail);
        setNotice(
          'Jika email tersebut terdaftar di DUITKU, tautan reset kata sandi telah dikirim via Firebase Auth. Periksa kotak masuk maupun folder Spam Anda.'
        );
      } catch (err: any) {
        setError(mapAuthError(err).message);
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'daftar' && !cleanName) {
      setError('Isi nama lengkap.');
      return;
    }

    if (!password || password.length < 6) {
      setError('Kata sandi minimal 6 karakter.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        const result = await authService.signInWithEmail(cleanEmail, password);
        onSuccess(`Halo, ${result.user.displayName.split(' ')[0]}`);
      } else {
        const result = await authService.signUpWithEmail(cleanName, cleanEmail, password);
        if (result.requiresEmailConfirmation) {
          setNotice(
            `Akun berhasil didaftarkan untuk ${cleanEmail}. Tautan verifikasi telah dikirim ke email Anda. Klik tautan tersebut terlebih dahulu sebelum masuk.`
          );
          setPassword('');
          setShowPassword(false);
          setMode('login');
          return;
        }
        onSuccess(`Selamat datang di DUITKU, ${result.user.displayName.split(' ')[0]}`);
      }
    } catch (err: any) {
      const mapped = mapAuthError(err);
      setError(mapped.message);
      if (mapped.unverified) {
        setCanResendVerification(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setNotice('');
    setCanResendVerification(false);

    if (!isAppConfigured) {
      setError(
        configErrorMessage ||
          'Konfigurasi Firebase Auth atau API backend belum tersedia. Login Google tidak dapat dilakukan.'
      );
      return;
    }

    setLoading(true);
    try {
      const result = await authService.signInWithGoogle();
      onSuccess(`Halo, ${result.user.displayName.split(' ')[0]}`);
    } catch (err: any) {
      const mapped = mapAuthError(err);
      setError('Gagal masuk dengan Google: ' + mapped.message);
    } finally {
      setLoading(false);
    }
  };

  const heading =
    mode === 'daftar'
      ? 'Buat akun DUITKU'
      : mode === 'lupa'
      ? 'Lupa Kata Sandi'
      : 'Masuk ke DUITKU';

  const badgeText = !isAppConfigured
    ? '● Config Error'
    : apiHealthy === true
    ? '● Firebase + API Aktif'
    : apiHealthy === false
    ? '● API Offline'
    : '● Memeriksa API...';

  const badgeClass = !isAppConfigured || apiHealthy === false ? 'rd' : 'lm';

  return (
    <div id="auth">
      <div className="ax">
        <div className="al">
          <div>
            <h1>DUITKU</h1>
            <p>Catat, pantau, dan atur uangmu tanpa ribet.</p>
          </div>
          <div className="bk">
            <i />
            <i />
            <i />
          </div>
        </div>

        <div className="ar" id="af">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <h2>{heading}</h2>
            <em className={`bdg ${badgeClass}`}>{badgeText}</em>
          </div>

          {!isAppConfigured && configErrorMessage && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: '14px',
                background: 'rgba(224, 97, 138, 0.12)',
                color: 'var(--neg)',
                fontSize: '13px',
                fontWeight: 600,
                lineHeight: 1.45,
              }}
            >
              {configErrorMessage}
            </div>
          )}

          {mode !== 'lupa' && (
            <div className="chips">
              <button
                type="button"
                className={`chip ${mode === 'login' ? 'on' : ''}`}
                onClick={() => switchMode('login')}
              >
                Masuk
              </button>
              <button
                type="button"
                className={`chip ${mode === 'daftar' ? 'on' : ''}`}
                onClick={() => switchMode('daftar')}
              >
                Daftar
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="fm" style={{ gap: '14px' }}>
            {mode === 'lupa' && (
              <p className="mu">
                Masukkan email akun Anda. Kami akan mengirimkan tautan untuk mengatur ulang kata sandi.
              </p>
            )}

            {mode === 'daftar' && (
              <label className="fld">
                Nama lengkap
                <input
                  type="text"
                  autoComplete="name"
                  placeholder="Nama lengkap Anda"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={loading || !isAppConfigured}
                />
              </label>
            )}

            <label className="fld">
              Email
              <input
                type="email"
                autoComplete="email"
                placeholder="nama@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={loading || !isAppConfigured}
              />
            </label>

            {mode !== 'lupa' && (
              <div style={{ display: 'grid', gap: '6px' }}>
                <label className="fld">
                  Kata sandi
                  <div className="pw-wrap">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'daftar' ? 'new-password' : 'current-password'}
                      placeholder="Minimal 6 karakter"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={loading || !isAppConfigured}
                    />
                    <button
                      type="button"
                      className="pw-eye"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                      aria-pressed={showPassword}
                      disabled={loading || !isAppConfigured}
                    >
                      <Icon name={showPassword ? 'eyeoff' : 'eye'} />
                    </button>
                  </div>
                </label>

                {mode === 'login' && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="auth-link"
                      onClick={() => switchMode('lupa')}
                      disabled={loading || !isAppConfigured}
                    >
                      Lupa Kata Sandi?
                    </button>
                  </div>
                )}
              </div>
            )}

            {notice && (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '14px',
                  background: 'rgba(211, 247, 95, 0.22)',
                  color: 'var(--ink)',
                  fontSize: '13px',
                  fontWeight: 600,
                  lineHeight: 1.45,
                }}
              >
                {notice}
              </div>
            )}

            {error ? (
              <div style={{ display: 'grid', gap: '8px' }}>
                <p className="er" id="er">
                  {error}
                </p>
                {canResendVerification && mode === 'login' && (
                  <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
                    <button
                      type="button"
                      className="auth-link"
                      onClick={handleResendVerification}
                      disabled={loading}
                    >
                      Kirim ulang email verifikasi
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="er" id="er" style={{ minHeight: '18px' }} />
            )}

            <button
              type="submit"
              className="btn lime"
              style={{ padding: '16px', width: '100%' }}
              disabled={loading || !isAppConfigured}
            >
              <Icon name="check" />
              {loading
                ? 'Memproses...'
                : mode === 'daftar'
                ? 'Daftar sekarang'
                : mode === 'lupa'
                ? 'Kirim Tautan Reset'
                : 'Masuk'}
            </button>

            {mode === 'lupa' ? (
              <div style={{ textAlign: 'center', marginTop: '4px' }}>
                <button
                  type="button"
                  className="auth-link"
                  onClick={() => switchMode('login')}
                  disabled={loading}
                >
                  Kembali ke halaman masuk
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn google"
                onClick={handleGoogleSignIn}
                disabled={loading || !isAppConfigured}
                style={{
                  padding: '14px',
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '10px',
                  fontWeight: 700,
                  borderRadius: '99px',
                }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.16 0 9.98 0 12s.45 3.84 1.25 5.42l4.03-3.15z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                  />
                </svg>
                Masuk dengan Google
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};
