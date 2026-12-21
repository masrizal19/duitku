import React, { useRef, useEffect, useState, useCallback } from 'react';
import { PAGES } from '../utils/constants';
import { Icon } from './Icon';
import { ini } from '../utils/formatters';
import { ViewPage, Profile } from '../types';

interface SidebarProps {
  currentPage: ViewPage;
  onNavigate: (page: ViewPage) => void;
  profile: Profile | null;
  theme: string;
  onToggleTheme: () => void;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentPage,
  onNavigate,
  profile,
  theme,
  onToggleTheme,
  onLogout,
}) => {
  const navRef = useRef<HTMLDivElement>(null);
  const [indStyle, setIndStyle] = useState<{ height: number; transform: string }>({
    height: 46,
    transform: 'translateY(0px)',
  });

  const syncIndicator = useCallback(() => {
    if (!navRef.current) return;
    const activeBtn = navRef.current.querySelector('button.on') as HTMLElement | null;
    if (activeBtn && activeBtn.offsetHeight > 0) {
      setIndStyle({
        height: activeBtn.offsetHeight,
        transform: `translateY(${activeBtn.offsetTop}px)`,
      });
    }
  }, []);

  useEffect(() => {
    syncIndicator();
  }, [currentPage, syncIndicator]);

  useEffect(() => {
    window.addEventListener('resize', syncIndicator);
    const navEl = navRef.current;
    const observer =
      typeof ResizeObserver !== 'undefined' && navEl
        ? new ResizeObserver(() => syncIndicator())
        : null;
    if (observer && navEl) observer.observe(navEl);

    return () => {
      window.removeEventListener('resize', syncIndicator);
      observer?.disconnect();
    };
  }, [syncIndicator]);

  const initials = profile?.name ? ini(profile.name) : '?';

  return (
    <aside className="sb hidden md:flex" aria-label="Navigasi utama">
      <div className="lg">
        <div className="lgm" title="DUITKU">
          <Icon name="wallet" />
        </div>
        <span className="lgt">DUITKU</span>
      </div>

      <nav className="nv" id="nv" ref={navRef}>
        <span
          className="ind"
          style={{
            height: `${indStyle.height}px`,
            transform: indStyle.transform,
          }}
        />
        {PAGES.map(([k, n, i]) => (
          <button
            key={k}
            className={currentPage === k ? 'on' : ''}
            onClick={() => onNavigate(k as ViewPage)}
            data-v={k}
            title={n}
            aria-label={n}
            aria-current={currentPage === k ? 'page' : undefined}
          >
            <Icon name={i} />
            <span>{n}</span>
          </button>
        ))}
      </nav>

      <div className="sbf">
        <div className="uc" title={profile?.name || 'Pengguna'}>
          <div
            className="av"
            id="sav"
            style={profile?.avatar ? { backgroundImage: `url(${profile.avatar})` } : {}}
          >
            {profile?.avatar ? '' : initials}
          </div>
          <div>
            <b id="sun">{profile?.name || 'Pengguna'}</b>
            <small id="sue">{profile?.email || '-'}</small>
          </div>
        </div>

        <div className="sbr">
          <button
            id="thb"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Ganti ke tema terang' : 'Ganti ke tema gelap'}
            title={theme === 'dark' ? 'Tema terang' : 'Tema gelap'}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <button
            id="lob"
            onClick={onLogout}
            aria-label="Keluar"
            title="Keluar"
          >
            <Icon name="out" />
          </button>
        </div>
      </div>
    </aside>
  );
};
