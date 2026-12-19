import React from 'react';
import { RefreshCw, X } from 'lucide-react';

interface UpdateBannerProps {
  visible: boolean;
  hasActiveSession: boolean;
  onRefresh: () => void;
  onDismiss: () => void;
}

/**
 * Safe PWA update banner.
 * Never forces a reload while the user is taking attendance so unsaved work is protected.
 */
export const UpdateBanner: React.FC<UpdateBannerProps> = ({
  visible,
  hasActiveSession,
  onRefresh,
  onDismiss,
}) => {
  if (!visible) return null;

  return (
    <div
      className="banner info"
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        left: '50%',
        top: 12,
        transform: 'translateX(-50%)',
        zIndex: 80,
        width: 'min(92vw, 560px)',
        marginBottom: 0,
        boxShadow: 'var(--shadow-lg)',
        flexWrap: 'wrap',
        alignItems: 'center',
      }}
    >
      <RefreshCw size={18} style={{ flexShrink: 0 }} />
      <div className="banner-body" style={{ minWidth: 200 }}>
        <strong>New version of RollCall is ready.</strong>{' '}
        {hasActiveSession
          ? 'Finish or discard your active attendance before refreshing so nothing is interrupted.'
          : 'Refresh when convenient. Your saved classes and history stay intact.'}
      </div>
      <div className="flex-row" style={{ gap: 6 }}>
        {!hasActiveSession && (
          <button type="button" className="btn btn-sm btn-primary" onClick={onRefresh}>
            Refresh now
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          style={{ width: 32, height: 32 }}
          aria-label="Dismiss update notice"
          onClick={onDismiss}
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
};
