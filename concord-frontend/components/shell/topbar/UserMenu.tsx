'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { api } from '@/lib/api/client';
import { disconnectSocket } from '@/lib/realtime/socket';
import { User, LogOut, Settings, Shield, Zap, Users, Moon, Sun, Monitor } from 'lucide-react';
import { useThemeMode, LIGHT_MODE_AVAILABLE } from '@/components/common/ThemeToggle';
import { useTopbarPopover } from './useTopbarPopover';
import styles from './Topbar.module.css';

const AvatarSwitcher = dynamic(() => import('@/components/concordia/AvatarSwitcher'), { ssr: false });

interface UserMenuProps {
  powerMode?: boolean;
  onTogglePowerMode?: () => void;
  /** Menu anchor: below the avatar (Topbar) or beside it (sidebar rail). */
  placement?: 'below' | 'side';
}

// The avatar and its menu share the social indicators' full /auth/me response.
// On surfaces without that prefetch, only opening the menu requests identity.
export function useShellUser(enabled: boolean) {
  const { data } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => api.get('/api/auth/me').then((r) => r.data).catch(() => null),
    enabled,
    staleTime: 60000,
    retry: false,
  });
  return data;
}

export function UserMenu({ powerMode, onTogglePowerMode, placement = 'below' }: UserMenuProps) {
  const router = useRouter();
  const { open, dismiss, triggerProps, panelProps } = useTopbarPopover();
  const { theme, setTheme } = useThemeMode();
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor;
  const [showAvatarSwitcher, setShowAvatarSwitcher] = useState(false);
  const identity: { username?: string; email?: string } | undefined = useShellUser(open)?.user;
  const name = (identity?.username || identity?.email || '').trim();
  const initial = Array.from(name)[0]?.toUpperCase();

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
    <div className="relative">
      <button
        {...triggerProps}
        type="button"
        className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-lattice-elevated transition-colors"
        aria-label="User menu"
        aria-haspopup="menu"
      >
        <span className={styles.avatar} aria-hidden>{initial || <User size={16} />}</span>
      </button>

      {open && (
        <div
          {...panelProps}
          className={`absolute w-52 max-h-[calc(100dvh-5rem)] bg-lattice-surface border border-lattice-border rounded-xl shadow-xl z-50 overflow-y-auto ${placement === 'side' ? 'left-full bottom-0 ml-3' : 'right-0 top-full mt-2'}`}
          role="menu"
          aria-label="Account actions"
          onKeyDown={(event) => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'))
              .filter((item) => getComputedStyle(item).display !== 'none');
            const index = items.indexOf(event.target as HTMLElement);
            if (index === -1) return;
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + items.length + step) % items.length;
            items[next].focus();
          }}
        >
          {identity && name && (
            <div className="border-b border-lattice-border px-4 py-3">
              <p className="truncate text-sm font-medium text-white">{identity.username || identity.email}</p>
              {identity.username && identity.email && (
                <p className="truncate text-xs text-gray-400">{identity.email}</p>
              )}
            </div>
          )}
          <button
            onClick={() => {
              dismiss();
              router.push('/lenses/resonance');
            }}
            className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-300 hover:bg-lattice-elevated transition-colors"
            role="menuitem"
          >
            <Shield className="w-4 h-4" />
            System Health
          </button>
          <button
            onClick={() => {
              dismiss();
              router.push('/settings');
            }}
            className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-300 hover:bg-lattice-elevated transition-colors"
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
              className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-300 hover:bg-lattice-elevated transition-colors"
              role="menuitem"
            >
              <Zap className={`w-4 h-4 ${powerMode ? 'text-neon-blue' : ''}`} />
              Power Mode
              <span
                className={`ml-auto text-xs px-1.5 py-0.5 rounded ${
                  powerMode
                    ? 'bg-neon-blue/20 text-neon-blue'
                    : 'bg-lattice-elevated text-gray-400'
                }`}
              >
                {powerMode ? 'ON' : 'OFF'}
              </span>
            </button>
          )}
          {/* Phones drop the top-bar theme toggle for room; it lives here. */}
          {LIGHT_MODE_AVAILABLE && <button
            onClick={() => setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark')}
            className="sm:hidden w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-300 hover:bg-lattice-elevated transition-colors"
            role="menuitem"
          >
            <ThemeIcon className="w-4 h-4" />
            Theme
            <span className="ml-auto text-xs px-1.5 py-0.5 rounded bg-lattice-elevated text-gray-400 capitalize">{theme}</span>
          </button>}
          <div className="border-t border-lattice-border" />
          <button
            onClick={() => setShowAvatarSwitcher((v) => !v)}
            className="w-full flex items-center gap-3 px-4 py-3 text-sm text-gray-300 hover:bg-lattice-elevated transition-colors"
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
          <div className="border-t border-lattice-border" />
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3 text-sm text-red-400 hover:bg-red-500/10 transition-colors"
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
