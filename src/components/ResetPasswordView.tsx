import React, { useEffect, useState } from 'react';
import { authService } from '../services/auth';
import { auth, isFirebaseConfigured, firebaseConfigError } from '../lib/firebase';
import { Icon } from './Icon';

interface ResetPasswordViewProps {
  onBackToLogin: () => void;
  onToast: (msg: string) => void;
}

export const ResetPasswordView: React.FC<ResetPasswordViewProps> = ({
  onBackToLogin,
  onToast,
}) => {
  const [checkingSession, setCheckingSession] = useState(true);
  const [hasRecoveryAccess, setHasRecoveryAccess] = useState(false);
  const [oobCode, setOobCode] = useState<string | null>(null);
  const [targetEmail, setTargetEmail] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setCheckingSession(false);
      setHasRecoveryAccess(false);
      setError(
        firebaseConfigError ||
          'Konfigurasi Firebase Authentication tidak tersedia. Tidak dapat memproses pemulihan kata sandi.'
      );
      return;
    }

    let active = true;

    const verifyCode = async () => {
      const searchParams = new URLSearchParams(window.location.search);
      const code = searchParams.get('oobCode');
      const mode = searchParams.get('mode');

      if (code && (!mode || mode === 'resetPassword')) {
        try {
          const email = await authService.verifyResetPasswordCode(code);
          if (!active) return;
          setOobCode(code);
          setTargetEmail(email);
          setHasRecoveryAccess(true);
          setCheckingSession(false);
          return;
        } catch (err: any) {
          if (!active) return;
          setHasRecoveryAccess(false);
          setCheckingSession(false);
          const errCode = err?.code || '';
          if (errCode === 'auth/expired-action-code') {
            setError(
              'Tautan reset kata sandi sudah kedaluwarsa. Silakan minta tautan reset yang baru.'
            );
          } else {
            setError(
              'Tautan reset kata sandi tidak valid atau sudah pernah digunakan. Silakan minta tautan baru.'
            );
          }
          return;
        }
      }

      if (auth?.currentUser) {
        if (!active) return;
        setTargetEmail(auth.currentUser.email || null);
        setHasRecoveryAccess(true);
        setCheckingSession(false);
        return;
      }

      if (!active) return;
      setHasRecoveryAccess(false);
      setCheckingSession(false);
    };

    verifyCode();

    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!newPassword || newPassword.length < 6) {
      setError('Kata sandi baru minimal 6 karakter.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Konfirmasi kata sandi baru tidak cocok.');
      return;
    }

    setLoading(true);
    try {
      if (oobCode) {
        await authService.confirmResetPassword(oobCode, newPassword);
      } else {
        await authService.updatePassword(newPassword);
      }

      setSuccessMsg(
        'Kata sandi berhasil diperbarui. Silakan masuk menggunakan kata sandi baru Anda.'
      );
      setNewPassword('');
      setConfirmPassword('');
      onToast('Kata sandi berhasil diperbarui');

      if (auth?.currentUser) {
        try {
          await authService.signOut();
        } catch {
          // abaikan jika sesi sudah keluar
        }
      }
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
        setError('Tautan reset sudah kedaluwarsa. Silakan minta tautan reset kata sandi baru.');
      } else if (code === 'auth/weak-password') {
        setError('Kata sandi terlalu lemah. Gunakan minimal 6 karakter.');
      } else {
        setError(err?.message || 'Gagal memperbarui kata sandi. Silakan minta tautan baru.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div id="auth">
      <div className="ax">
        <div className="al">
          <div>
            <h1>DUITKU</h1>
            <p>Atur ulang kata sandi akun Anda dengan aman.</p>
          </div>
          <div className="bk">
            <i />
            <i />
            <i />
          </div>
        </div>

        <div className="ar" id="af">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <h2>Buat Kata Sandi Baru</h2>
            <em className={`bdg ${isFirebaseConfigured ? 'lm' : 'rd'}`}>
              {isFirebaseConfigured ? '● Firebase Auth' : '● Config Error'}
            </em>
          </div>

          {checkingSession ? (
            <p className="mu" style={{ padding: '12px 0' }}>
              Memverifikasi tautan pemulihan kata sandi dari Firebase...
            </p>
          ) : successMsg ? (
            <div style={{ display: 'grid', gap: '16px' }}>
              <div
                style={{
                  padding: '14px',
                  borderRadius: '16px',
                  background: 'rgba(211, 247, 95, 0.22)',
                  color: 'var(--ink)',
                  fontSize: '14px',
                  fontWeight: 600,
                  lineHeight: 1.5,
                }}
              >
                {successMsg}
              </div>

              <button
                type="button"
                className="btn lime"
                style={{ padding: '16px', width: '100%' }}
                onClick={onBackToLogin}
              >
                <Icon name="check" />
                Masuk Sekarang
              </button>
            </div>
          ) : !hasRecoveryAccess ? (
            <div style={{ display: 'grid', gap: '16px' }}>
              <p className="er">
                {error ||
                  'Tautan reset kata sandi tidak valid atau sudah kedaluwarsa. Silakan minta tautan reset yang baru.'}
              </p>
              <button
                type="button"
                className="btn lime"
                style={{ padding: '16px', width: '100%' }}
                onClick={onBackToLogin}
              >
                Kembali ke Halaman Masuk
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="fm" style={{ gap: '14px' }}>
              <p className="mu">
                {targetEmail
                  ? `Masukkan kata sandi baru minimal 6 karakter untuk akun ${targetEmail}.`
                  : 'Masukkan kata sandi baru minimal 6 karakter untuk akun Anda.'}
              </p>

              <label className="fld">
                Kata sandi baru
                <div className="pw-wrap">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Minimal 6 karakter"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={loading}
                  />
                  <button
                    type="button"
                    className="pw-eye"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? 'Sembunyikan kata sandi baru' : 'Lihat kata sandi baru'}
                    aria-pressed={showNewPassword}
                    disabled={loading}
                  >
                    <Icon name={showNewPassword ? 'eyeoff' : 'eye'} />
                  </button>
                </div>
              </label>

              <label className="fld">
                Konfirmasi kata sandi baru
                <div className="pw-wrap">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Ulangi kata sandi baru"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={loading}
                  />
                  <button
                    type="button"
                    className="pw-eye"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword
                        ? 'Sembunyikan konfirmasi kata sandi'
                        : 'Lihat konfirmasi kata sandi'
                    }
                    aria-pressed={showConfirmPassword}
                    disabled={loading}
                  >
                    <Icon name={showConfirmPassword ? 'eyeoff' : 'eye'} />
                  </button>
                </div>
              </label>

              {error ? (
                <p className="er">{error}</p>
              ) : (
                <p className="er" style={{ minHeight: '18px' }} />
              )}

              <button
                type="submit"
                className="btn lime"
                style={{ padding: '16px', width: '100%' }}
                disabled={loading}
              >
                <Icon name="check" />
                {loading ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}
              </button>

              <div style={{ textAlign: 'center' }}>
                <button
                  type="button"
                  className="auth-link"
                  onClick={onBackToLogin}
                  disabled={loading}
                >
                  Kembali ke halaman masuk
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
