import React, { useState, useRef } from 'react';
import { Profile, UserSettings } from '../../types';
import { Icon } from '../Icon';
import { ini } from '../../utils/formatters';

interface SettingsViewProps {
  profile: Profile | null;
  onUpdateName: (name: string) => void;
  onUpdateAvatar: (avatar: string | null) => void;
  onUpdateSettings: (settings: UserSettings) => void;
  onLogout: () => void;
  onToast: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  profile,
  onUpdateName,
  onUpdateAvatar,
  onUpdateSettings,
  onLogout,
  onToast,
}) => {
  const [name, setName] = useState(profile?.name || '');
  const [isSaved, setIsSaved] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const settings = profile?.settings || { notif: 1, kunci: 0, ringkas: 1, tgt: 1 };

  const handleToggle = (key: keyof UserSettings) => {
    const newSettings = { ...settings, [key]: settings[key] ? 0 : 1 };
    onUpdateSettings(newSettings);
    onToast('Preferensi diperbarui');
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const minDim = Math.min(img.width, img.height);
          ctx.drawImage(
            img,
            (img.width - minDim) / 2,
            (img.height - minDim) / 2,
            minDim,
            minDim,
            0,
            0,
            256,
            256
          );
          const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
          onUpdateAvatar(dataUrl);
          onToast('Foto profil diperbarui');
        }
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      onToast('Nama tidak boleh kosong');
      return;
    }
    onUpdateName(cleanName);
    setIsSaved(true);
    onToast('Profil berhasil disimpan');
    setTimeout(() => setIsSaved(false), 2000);
  };

  const prefRows: Array<[keyof UserSettings, string, string, string]> = [
    ['notif', 'Pengingat tagihan', 'Pengingat otomatis sehari sebelum jatuh tempo', 'bell'],
    ['kunci', 'Kunci aplikasi', 'Minta PIN saat membuka DUITKU', 'shield'],
    ['ringkas', 'Ringkasan mingguan', 'Tampilkan rekap pengeluaran tiap pekan', 'note'],
    ['tgt', 'Target tabungan', 'Tampilkan progres di dashboard', 'target'],
  ];

  const initials = profile?.name ? ini(profile.name) : '?';

  return (
    <div>
      <div className="ph rv">
        <div>
          <h1>Pengaturan</h1>
          <p>Sesuaikan profil dan preferensi aplikasi DUITKU</p>
        </div>
      </div>

      <div className="two">
        {/* CARD PROFIL */}
        <div className="card rv">
          <div className="ch">
            <h3>Profil Pengguna</h3>
            <em className="bdg" style={{ margin: 0 }}>
              Personal
            </em>
          </div>

          <div className="prof">
            <div
              className="av xl"
              style={profile?.avatar ? { backgroundImage: `url(${profile.avatar})` } : {}}
            >
              {profile?.avatar ? '' : initials}
            </div>

            <div className="chips">
              <input
                type="file"
                ref={fileInputRef}
                onChange={handlePhotoUpload}
                accept="image/*"
                hidden
              />
              <button
                type="button"
                className="chip"
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="camera" />
                Ganti foto
              </button>
              {profile?.avatar && (
                <button
                  type="button"
                  className="chip"
                  onClick={() => {
                    onUpdateAvatar(null);
                    onToast('Foto profil dihapus');
                  }}
                  style={{ color: 'var(--neg)' }}
                >
                  <Icon name="trash" />
                  Hapus foto
                </button>
              )}
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="fm">
            <label className="fld">
              <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                Nama lengkap
                <span id="cc">{name.length} / 40</span>
              </span>
              <input
                id="pn"
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>

            <label className="fld">
              <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                Email terdaftar
                <span>
                  <Icon name="lock" />
                </span>
              </span>
              <input value={profile?.email || '-'} readOnly />
            </label>

            <button
              type="submit"
              className="btn"
              id="spb"
              style={{
                padding: '16px',
                background: isSaved ? 'var(--lime)' : undefined,
                color: isSaved ? '#2e2150' : undefined,
              }}
            >
              <Icon name="check" />
              {isSaved ? 'Tersimpan rapi' : 'Simpan profil'}
            </button>
          </form>
        </div>

        {/* CARD PREFERENSI */}
        <div className="card rv">
          <div className="ch">
            <h3>Preferensi Aplikasi</h3>
          </div>

          {prefRows.map(([key, title, subtitle, iconName]) => {
            const isChecked = Boolean(settings[key]);
            return (
              <div key={key} className="tg">
                <div>
                  <span className="mi">
                    <Icon name={iconName} />
                  </span>
                  <div>
                    <b>{title}</b>
                    <small>{subtitle}</small>
                  </div>
                </div>

                <button
                  className={`sw ${isChecked ? 'on' : ''}`}
                  role="switch"
                  aria-checked={isChecked}
                  onClick={() => handleToggle(key)}
                  aria-label={title}
                />
              </div>
            );
          })}

          <div className="lang">
            <div>
              Bahasa antarmuka
              <small>Bahasa sistem aplikasi</small>
            </div>
            <span className="chip on">Indonesia (ID)</span>
          </div>

          <button className="lo" onClick={onLogout}>
            <Icon name="out" />
            Keluar dari akun
          </button>

          <div className="ver">DUITKU Web v2.5.0</div>
        </div>
      </div>
    </div>
  );
};
