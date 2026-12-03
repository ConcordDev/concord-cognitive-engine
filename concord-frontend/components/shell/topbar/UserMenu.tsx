'use client';

import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { api } from '@/lib/api/client';
import { disconnectSocket } from '@/lib/realtime/socket';
import { User, LogOut, Settings, Shield, Zap, Users, Moon, Sun, Monitor } from 'lucide-react';
import { useThemeMode } from '@/components/common/ThemeToggle';

const AvatarSwitcher = dynamic(() => import('@/components/concordia/AvatarSwitcher'), { ssr: false });

interface UserMenuProps {
  powerMode?: boolean;
  onTogglePowerMode?: () => void;
  /** Menu anchor: below the avatar (Topbar) or beside it (sidebar rail). */
  placement?: 'below' | 'side';
}

export function UserMenu({ powerMode, onTogglePowerMode, placement = 'below' }: UserMenuProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { theme, setTheme } = useThemeMode();
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;
  const [showAvatarSwitcher, setShowAvatarSwitcher] = useState(false);
  // FIX-government-010: the menu offered Sign Out without ever saying
  // WHO is signed in. Identity comes from /api/auth/me (the platform's
  // own identity read), fetched lazily on first open; if it cannot be
  // read, the header simply does not render — never a guessed name.
  const [identity, setIdentity] = useState<{ username?: string; email?: string } | null>(null);
  const identityTried = useRef(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || identityTried.current) return;
    identityTried.current = true;
    api.get('/api/auth/me')
      .then((res) => {
        const user = (res.data as { user?: { username?: string; email?: string } })?.user;
        if (user && (user.username || user.email)) setIdentity({ username: user.username, email: user.email });
      })
      .catch(() => { /* no header rather than a wrong name */ });
  }, [open ]);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const handleLogout = async () => {
    try {
      await api.post('/api/auth/logout', {});
    } catch {
      // Logout even if the API call fails
    }
    disconnectSocket();
    localStorage.removeItem('concord_entered');
    localStorage.removeItem('concord_api_key');
    window.location.href = '/login';
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-[40px] min-w-[40px] items-center justify-center gap-2 p-1.5 lg:min-h-0 lg:min-w-0 lg:p-2 rounded-xl outline-none hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-violet-400/70 transition-colors"
        aria-label="User menu"
        aria-expanded={open}
        aria-haspopup="true"
      >
        <div className="w-7 h-7 lg:w-8 lg:h-8 rounded-full bg-gradient-to-br from-neon-purple to-neon-blue flex items-center justify-center">
          <User className="w-3.5 h-3.5 lg:w-4 lg:h-4" />
        </div>
      </button>

      {open && (
        <div
          className={`absolute w-56 bg-[#0d0d16]/95 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl shadow-black/60 z-50 overflow-hidden p-1 ${placement === 'side' ? 'left-full bottom-0 ml-3' : 'right-0 top-full mt-2'}`}
          role="menu"
        >
          {identity && (
            <div className="border-b border-white/[0.07] px-3 py-2.5 mb-1">
              <p className="truncate text-sm font-medium text-white">{identity.username || identity.email}</p>
              {identity.username && identity.email && (
                <p className="truncate text-xs text-zinc-400">{identity.email}</p>
              )}
            </div>
          )}
          <button
            onClick={() => {
              setOpen(false);
              router.push('/lenses/resonance');
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-[13px] text-zinc-300 hover:bg-white/[0.06] rounded-xl outline-none focus-visible:bg-white/[0.08] transition-colors"
            role="menuitem"
          >
            <Shield className="w-4 h-4" />
            System Health
          </button>
          <button
            onClick={() => {
              setOpen(false);
              router.push('/settings');
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-[13px] text-zinc-300 hover:bg-white/[0.06] rounded-xl outline-none focus-visible:bg-white/[0.08] transition-colors"
            role="menuitem"
          >
            <Settings className="w-4 h-4" />
            Settings
          </button>
          {onTogglePowerMode && (
            <button
              onClick={() => {
                onTogglePowerMode();
              }}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-[13px] text-zinc-300 hover:bg-white/[0.06] rounded-xl outline-none focus-visible:bg-white/[0.08] transition-colors"
              role="menuitem"
            >
              <Zap className={`w-4 h-4 ${powerMode ? 'text-neon-blue' : ''}`} />
              Power Mode
              <span
                className={`ml-auto text-xs px-1.5 py-0.5 rounded ${
                  powerMode
                    ? 'bg-neon-blue/20 text-neon-blue'
                    : 'bg-white/[0.06] text-zinc-400'
                }`}
              >
                {powerMode ? 'ON' : 'OFF'}
              </span>
            </button>
          )}
          {/* Phones drop the top-bar theme toggle for room; it lives here. */}
          <button
            onClick={() => setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark')}
            className="sm:hidden w-full flex items-center gap-3 px-3 py-2.5 text-[13px] text-zinc-300 hover:bg-white/[0.06] rounded-xl outline-none focus-visible:bg-white/[0.08] transition-colors"
            role="menuitem"
          >
            <ThemeIcon className="w-4 h-4" />
            Theme
            <span className="ml-auto text-xs px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400 capitalize">{theme}</span>
          </button>
          <div className="my-1 border-t border-white/[0.07]" />
          <button
            onClick={() => setShowAvatarSwitcher((v) => !v)}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-[13px] text-zinc-300 hover:bg-white/[0.06] rounded-xl outline-none focus-visible:bg-white/[0.08] transition-colors"
            role="menuitem"
          >
            <Users className="w-4 h-4" />
            Avatars
          </button>
          {showAvatarSwitcher && (
            <div className="px-3 pb-3">
              <AvatarSwitcher />
            </div>
          )}
          <div className="my-1 border-t border-white/[0.07]" />
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-[13px] text-red-400 hover:bg-red-500/10 rounded-xl outline-none focus-visible:bg-red-500/10 transition-colors"
            role="menuitem"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      )}
    </div>
  );
}
