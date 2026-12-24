import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AppSettings, BackupPayload, ThemeMode } from '../types';
import type { InstalledAppVersion, UpdateCheckResult } from '../lib/appUpdate';
import {
  estimateStorageQuota,
  exportBackupPayload,
  validateBackupPayload,
} from '../db/storage';
import { triggerTextDownload } from '../lib/attendance';
import { formatIsoRelative, getLocalDateStr } from '../lib/id';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface SettingsScreenProps {
  settings: AppSettings;
  storageRefreshKey: number;
  installedVersion?: InstalledAppVersion;
  onCheckForUpdate?: () => Promise<UpdateCheckResult>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRestoreBackup: (payload: BackupPayload, mode: 'merge' | 'replace') => Promise<void>;
  onClearAll: () => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  settings,
  storageRefreshKey,
  installedVersion,
  onCheckForUpdate,
  onUpdateSettings,
  onRestoreBackup,
  onClearAll,
  onNotify,
}) => {
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [quota, setQuota] = useState<{
    usageBytes: number | null;
    quotaBytes: number | null;
    persisted: boolean | null;
  }>({ usageBytes: null, quotaBytes: null, persisted: null });

  const [pendingBackup, setPendingBackup] = useState<BackupPayload | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void estimateStorageQuota().then(setQuota);
  }, [storageRefreshKey]);

  const handleExportBackup = async () => {
    try {
      const payload = await exportBackupPayload();
      const filename = `RollCall_Backup_${getLocalDateStr()}.json`;
      triggerTextDownload(filename, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
      await onUpdateSettings({ lastBackupAt: payload.exportedAt });
      onNotify(`Saved backup file ${filename}`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not export backup file.',
        'error',
      );
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const checked = validateBackupPayload(parsed);
      if (!checked.valid || !checked.payload) {
        onNotify(checked.error ?? 'Invalid backup file.', 'error');
        return;
      }
      setRestoreMode('merge');
      setPendingBackup(checked.payload);
    } catch {
      onNotify('That file could not be read as valid JSON. Pick a RollCall backup file.', 'error');
    }
  };

  const usageLabel =
    quota.usageBytes !== null
      ? quota.usageBytes < 1024 * 1024
        ? `${(quota.usageBytes / 1024).toFixed(1)} KB`
        : `${(quota.usageBytes / (1024 * 1024)).toFixed(2)} MB`
      : 'Unavailable';

  const quotaLabel =
    quota.quotaBytes !== null
      ? `${Math.round(quota.quotaBytes / (1024 * 1024))} MB approx.`
      : 'Depends on browser & device';

  return (
    <div className="stack-md" style={{ maxWidth: 760 }}>
      <div className="page-header">
        <div>
          <h2 className="page-title">Settings & backup</h2>
          <p className="page-subtitle">
            Appearance, accessibility, private on-device storage, and local JSON backups.
          </p>
        </div>
      </div>

      {/* Appearance & Accessibility */}
      <section className="card">
        <h3 className="section-title">Appearance & accessibility</h3>

        <div className="setting-row">
          <div>
            <div className="field-label">Color theme</div>
            <div className="field-hint">Saved locally on this device.</div>
          </div>
          <select
            className="select"
            style={{ width: 'auto', minWidth: 140 }}
            aria-label="Color theme"
            value={settings.theme}
            onChange={(e) => void onUpdateSettings({ theme: e.target.value as ThemeMode })}
          >
            <option value="system">System default</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>

        <div className="setting-row">
          <div>
            <div className="field-label">High-contrast mode</div>
            <div className="field-hint">Stronger borders and text contrast for bright classrooms.</div>
          </div>
          <label className="switch">
            <input
              type="checkbox"
              checked={settings.highContrast}
              onChange={(e) => void onUpdateSettings({ highContrast: e.target.checked })}
            />
            <span className="switch-track" />
            <span className="switch-thumb" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="field-label">Large text mode</div>
            <div className="field-hint">Increases font sizes across the app for arm&apos;s-length reading.</div>
          </div>
          <label className="switch">
            <input
              type="checkbox"
              checked={settings.largeText}
              onChange={(e) => void onUpdateSettings({ largeText: e.target.checked })}
            />
            <span className="switch-track" />
            <span className="switch-thumb" />
          </label>
        </div>

        <div className="setting-row">
          <div>
            <div className="field-label">Reduced motion</div>
            <div className="field-hint">Minimizes transitions and animations.</div>
          </div>
          <label className="switch">
            <input
              type="checkbox"
              checked={settings.reducedMotion}
              onChange={(e) => void onUpdateSettings({ reducedMotion: e.target.checked })}
            />
            <span className="switch-track" />
            <span className="switch-thumb" />
          </label>
        </div>
      </section>

      {/* Local Backup & Restore */}
      <section className="card stack-md">
        <div className="flex-between flex-wrap">
          <h3 className="section-title" style={{ margin: 0 }}>
            <HardDrive size={19} />
            Backup & restore (JSON)
          </h3>
          <span className="chip">{formatIsoRelative(settings.lastBackupAt)}</span>
        </div>

        <p className="text-sm text-muted" style={{ margin: 0, lineHeight: 1.55 }}>
          <strong>How backup works:</strong> Tap <em>Save backup file</em> to download one small file containing all your classes, student rosters, and attendance history. Save it somewhere safe (like your computer, USB drive, or phone files). To move to another phone or restore after clearing browser data, tap <em>Restore from backup</em> and pick that file.
        </p>

        <div className="flex-row flex-wrap">
          <button type="button" className="btn btn-primary" onClick={() => void handleExportBackup()}>
            <Download size={17} /> Save backup file
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleImportFile(file);
            }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={17} /> Restore from backup
          </button>
        </div>
      </section>

      {/* Storage Limits & Privacy */}
      <section className="card stack-sm">
        <h3 className="section-title">
          <ShieldCheck size={19} />
          Privacy & local storage limits
        </h3>
        <div className="banner info" style={{ marginBottom: 4 }}>
          <ShieldCheck size={18} />
          <div className="banner-body">
            <strong>Your student data never leaves this device.</strong> RollCall has no accounts, no cloud database, no analytics, and no remote OCR or font requests.
          </div>
        </div>
        <div className="stats-grid" style={{ marginBottom: 8 }}>
          <div className="stat-card">
            <span className="stat-value" style={{ fontSize: '1.25rem' }}>
              {usageLabel}
            </span>
            <span className="stat-label">Storage used on this device</span>
          </div>
          <div className="stat-card">
            <span className="stat-value" style={{ fontSize: '1.25rem' }}>
              {quotaLabel}
            </span>
            <span className="stat-label">Approximate browser quota</span>
          </div>
        </div>
        <p className="text-sm text-muted" style={{ margin: 0, lineHeight: 1.5 }}>
          Records are stored in this browser&apos;s local <strong>IndexedDB</strong> database. Typically browsers allow hundreds of megabytes, which holds thousands of attendance sessions. However, <strong>clearing browser site data, uninstalling the browser, or using Private/Incognito mode can permanently erase your records</strong>. Please export a JSON backup regularly.
        </p>
      </section>

      {/* Install PWA & Future Android Packaging */}
      <section className="card stack-sm">
        <h3 className="section-title">
          <Smartphone size={19} />
          Install as app & Android packaging
        </h3>
        <ul className="text-sm text-muted" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.65 }}>
          <li>
            <strong>On Android (Chrome):</strong> Open this site, tap the menu (<strong>⋮</strong>), and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>. After the first load, core features, PDF export, and local OCR work without internet.
          </li>
          <li>
            <strong>On iPhone / iPad (Safari):</strong> Tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>.
          </li>
          <li>
            <strong>On Desktop (Chrome / Edge):</strong> Click the install icon in the address bar to launch RollCall in its own window.
          </li>
          <li>
            <strong>Packaging as a native Android APK/AAB:</strong> This Vite web app is ready to wrap with <strong>Capacitor</strong> (<code>npx cap add android</code>). See the project <code>README.md</code> for step-by-step instructions.
          </li>
        </ul>
      </section>

      {/* App updates */}
      {onCheckForUpdate && installedVersion && (
        <section className="card stack-sm">
          <div className="flex-between flex-wrap" style={{ gap: 12 }}>
            <div>
              <h3 className="section-title" style={{ margin: '0 0 2px' }}>
                <RefreshCw size={18} />
                App updates
              </h3>
              <p className="text-sm text-muted" style={{ margin: 0 }}>
                Installed version: <strong>v{installedVersion.versionName}</strong> (code {installedVersion.versionCode})
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={checkingUpdate}
              onClick={() => {
                setCheckingUpdate(true);
                void onCheckForUpdate()
                  .then((res) => setUpdateResult(res))
                  .finally(() => setCheckingUpdate(false));
              }}
            >
              <RefreshCw size={16} />
              {checkingUpdate
                ? 'Checking…'
                : updateResult?.status === 'error'
                  ? 'Retry'
                  : 'Check for updates'}
            </button>
          </div>
          {updateResult && updateResult.status === 'up_to_date' && (
            <p className="text-sm text-muted" style={{ margin: 0 }}>
              You are already on the latest published version.
            </p>
          )}
          {updateResult && updateResult.status === 'disabled' && (
            <p className="text-sm text-muted" style={{ margin: 0 }}>
              {updateResult.message}
            </p>
          )}
          {updateResult && updateResult.status === 'error' && (
            <p className="text-sm" style={{ margin: 0, color: 'var(--color-warn)' }} role="status">
              {updateResult.message}
            </p>
          )}
        </section>
      )}

      {/* Reset / Danger zone */}
      <section className="card stack-md">
        <h3 className="section-title">Reset local data</h3>
        <div className="flex-between flex-wrap" style={{ gap: 12 }}>
          <div style={{ maxWidth: 420 }}>
            <div className="field-label" style={{ color: 'var(--color-absent)' }}>
              Erase all local data
            </div>
            <div className="field-hint">
              Deletes all classes, students, and attendance history from this browser. Export a backup first.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-danger-outline"
            onClick={() => setWipeConfirmOpen(true)}
          >
            <Trash2 size={17} /> Clear all data
          </button>
        </div>
      </section>

      {/* Restore backup modal */}
      <ConfirmDialog
        open={Boolean(pendingBackup)}
        title="Restore from backup file?"
        confirmLabel={restoreMode === 'replace' ? 'Replace & restore' : 'Merge backup'}
        confirmVariant={restoreMode === 'replace' ? 'danger' : 'primary'}
        onClose={() => setPendingBackup(null)}
        onConfirm={() => {
          if (!pendingBackup) return;
          void onRestoreBackup(pendingBackup, restoreMode).then(() => setPendingBackup(null));
        }}
      >
        {pendingBackup && (
          <div className="stack-sm">
            <p style={{ margin: 0 }}>
              This backup contains <strong>{pendingBackup.classes.length} classes</strong>,{' '}
              <strong>{pendingBackup.students.length} students</strong>, and{' '}
              <strong>{pendingBackup.sessions.length} sessions</strong> (exported{' '}
              {formatIsoRelative(pendingBackup.exportedAt)}).
            </p>
            <label className="field">
              <span className="field-label">How should we restore it?</span>
              <select
                className="select"
                value={restoreMode}
                onChange={(e) => setRestoreMode(e.target.value as 'merge' | 'replace')}
              >
                <option value="merge">Merge with existing records (safer)</option>
                <option value="replace">Replace all current records on this device</option>
              </select>
            </label>
          </div>
        )}
      </ConfirmDialog>

      {/* Clear all confirm */}
      <ConfirmDialog
        open={wipeConfirmOpen}
        title="Erase every record on this device?"
        description="This permanently removes all classes, rosters, and attendance history saved in this browser. This cannot be undone unless you have a JSON backup."
        confirmLabel="Erase everything"
        confirmVariant="danger"
        onClose={() => setWipeConfirmOpen(false)}
        onConfirm={() => {
          void onClearAll().then(() => setWipeConfirmOpen(false));
        }}
      >
        <div className="banner error" style={{ marginBottom: 0 }}>
          <AlertTriangle size={18} />
          <div className="banner-body">Make sure you have saved a backup file first.</div>
        </div>
      </ConfirmDialog>
    </div>
  );
};
