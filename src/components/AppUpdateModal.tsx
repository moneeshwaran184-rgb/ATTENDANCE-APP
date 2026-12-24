import React, { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, RefreshCw } from 'lucide-react';
import type { InstalledAppVersion, UpdateManifest } from '../lib/appUpdate';
import { ConfirmDialog } from './ConfirmDialog';

interface AppUpdateModalProps {
  open: boolean;
  installed: InstalledAppVersion;
  manifest: UpdateManifest | null;
  onLater: () => void;
  onOpenDownload: (url: string) => boolean;
}

export const AppUpdateModal: React.FC<AppUpdateModalProps> = ({
  open,
  installed,
  manifest,
  onLater,
  onOpenDownload,
}) => {
  const [openFailed, setOpenFailed] = useState(false);

  useEffect(() => {
    if (open) {
      setOpenFailed(false);
    }
  }, [open, manifest?.versionCode]);

  if (!open || !manifest) return null;

  const handleUpdate = () => {
    const ok = onOpenDownload(manifest.downloadUrl);
    setOpenFailed(!ok);
  };

  return (
    <ConfirmDialog
      open={open}
      title="Update available"
      onClose={onLater}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onLater}>
            Later
          </button>
          <button type="button" className="btn btn-primary" onClick={handleUpdate}>
            {openFailed ? <RefreshCw size={16} /> : <ExternalLink size={16} />}
            {openFailed ? 'Retry' : 'Update'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <p style={{ margin: 0, lineHeight: 1.55 }}>
          RollCall <strong>v{manifest.versionName}</strong> (code {manifest.versionCode}) is available.
          You are currently using <strong>v{installed.versionName}</strong> (code {installed.versionCode}).
        </p>

        {manifest.releaseNotes && (
          <div className="card-tonal text-sm" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
            <strong style={{ display: 'block', marginBottom: 4 }}>What&rsquo;s new</strong>
            {manifest.releaseNotes}
          </div>
        )}

        <p className="text-sm text-muted" style={{ margin: 0, lineHeight: 1.45 }}>
          Tapping <strong>Update</strong> opens the signed APK download in your phone&rsquo;s browser. Your classes, rosters, and attendance history stay safely on this device.
        </p>

        {openFailed && (
          <div className="banner error" role="alert" style={{ marginBottom: 0 }}>
            <AlertTriangle size={18} />
            <div className="banner-body">
              Could not open your browser for the download link. Please try <strong>Retry</strong> or visit the RollCall website manually.
            </div>
          </div>
        )}
      </div>
    </ConfirmDialog>
  );
};
