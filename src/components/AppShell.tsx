import React from 'react';
import {
  ClipboardCheck,
  History,
  Home,
  Settings,
  Users,
  WifiOff,
  Sun,
  Moon,
  Plus,
} from 'lucide-react';
import type { NavTab } from '../types';
import { formatReadableDateLong } from '../lib/id';

interface AppShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onQuickTakeAttendance: () => void;
  isOnline: boolean;
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  hideNavigation?: boolean;
  topbarTitle?: string;
  topbarSubtitle?: string;
  topbarLeft?: React.ReactNode;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'home', label: 'Overview', icon: Home },
  { id: 'classes', label: 'Classes', icon: Users },
  { id: 'history', label: 'History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  onQuickTakeAttendance,
  isOnline,
  resolvedTheme,
  onToggleTheme,
  hideNavigation = false,
  topbarTitle = 'RollCall',
  topbarSubtitle,
  topbarLeft,
  children,
}) => {
  const localDate = formatReadableDateLong();

  return (
    <div className="app-shell">
      {!hideNavigation && (
        <aside className="app-nav-rail" aria-label="Main navigation">
          <button
            type="button"
            className="brand-mark"
            onClick={() => onSelectTab('home')}
            title="RollCall Overview"
            aria-label="RollCall Overview"
            style={{ border: 'none' }}
          >
            <ClipboardCheck size={20} />
          </button>

          <button
            type="button"
            className="rail-fab"
            onClick={onQuickTakeAttendance}
            title="Choose a class to take attendance"
            aria-label="Choose a class to take attendance"
          >
            <Plus size={24} />
          </button>

          <nav className="rail-nav-list">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`nav-item ${activeTab === id ? 'active' : ''}`}
                aria-current={activeTab === id ? 'page' : undefined}
                onClick={() => onSelectTab(id)}
              >
                <span className="nav-pill">
                  <Icon size={20} />
                </span>
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </aside>
      )}

      <div className={`app-main-column ${hideNavigation ? 'no-bottom-nav' : ''}`}>
        <header className="app-topbar">
          <div className="topbar-brand">
            {topbarLeft ?? (
              <div className="brand-mark" aria-hidden="true">
                <ClipboardCheck size={20} />
              </div>
            )}
            <div className="topbar-title-group">
              <h1 className="topbar-title">{topbarTitle}</h1>
              <p className="topbar-subtitle">{topbarSubtitle ?? localDate}</p>
            </div>
          </div>

          <div className="topbar-actions">
            {!isOnline && (
              <span className="chip offline" role="status" aria-live="polite">
                <WifiOff size={14} />
                <span>Offline</span>
              </span>
            )}
            <button
              type="button"
              className="icon-btn"
              onClick={onToggleTheme}
              title={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {resolvedTheme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
            </button>
          </div>
        </header>

        <main className={hideNavigation ? '' : 'app-content'}>{children}</main>
      </div>

      {!hideNavigation && (
        <nav className="app-bottom-nav" aria-label="Bottom navigation">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`nav-item ${activeTab === id ? 'active' : ''}`}
              aria-current={activeTab === id ? 'page' : undefined}
              onClick={() => onSelectTab(id)}
            >
              <span className="nav-pill">
                <Icon size={20} />
              </span>
              <span>{label}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
};
