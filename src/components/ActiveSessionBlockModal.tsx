import React, { useState } from 'react';
import { AlertTriangle, Play, Trash2, X } from 'lucide-react';
import type { AttendanceSession } from '../types';
import { getSessionStats } from '../lib/attendance';
import { useBackHandler } from '../lib/backNavigation';

interface ActiveSessionBlockModalProps {
  open: boolean;
  activeSession: AttendanceSession | null;
  onClose: () => void;
  onContinue: (sessionId: string) => void;
  onDiscard: (sessionId: string) => Promise<void>;
}

export const ActiveSessionBlockModal: React.FC<ActiveSessionBlockModalProps> = ({
  open,
  activeSession,
  onClose,
  onContinue,
  onDiscard,
}) => {
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const [discarding, setDiscarding] = useState(false);

  useBackHandler(open && Boolean(activeSession), () => {
    if (discarding) return true;
    if (confirmingDiscard) {
      setConfirmingDiscard(false);
      return true;
    }
    onClose();
    return true;
  });

  if (!open || !activeSession) return null;

  const stats = getSessionStats(activeSession);
  const markedCount = stats.present + stats.absent;

  const handleClose = () => {
    setConfirmingDiscard(false);
    onClose();
  };

  const handleConfirmDiscard = async () => {
    setDiscarding(true);
    try {
      await onDiscard(activeSession.id);
      setConfirmingDiscard(false);
    } finally {
      setDiscarding(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="active-session-block-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !discarding) handleClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-header">
          <div className="flex-row">
            <AlertTriangle size={20} style={{ color: 'var(--color-warn)' }} />
            <h2 id="active-session-block-title" className="modal-title">
              {confirmingDiscard ? 'Discard this attendance?' : 'Attendance already in progress'}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={handleClose}
            aria-label="Close"
            disabled={discarding}
          >
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          {!confirmingDiscard ? (
            <>
              <div className="banner warn" style={{ marginBottom: 0 }}>
                <AlertTriangle size={18} />
                <div className="banner-body">
                  <strong>
                    Finish or discard the current attendance for {activeSession.classNameSnapshot} before starting another class.
                  </strong>
                </div>
              </div>
              <p className="text-sm text-muted" style={{ margin: 0, lineHeight: 1.5 }}>
                Current progress: <strong>{markedCount} of {stats.total}</strong> students marked ({stats.present} Present, {stats.absent} Absent, {stats.unmarked} unmarked). Only one unfinished attendance session is allowed at a time.
              </p>
            </>
          ) : (
            <p style={{ margin: 0, lineHeight: 1.5 }}>
              Discard the unfinished attendance draft for <strong>{activeSession.classNameSnapshot}</strong> ({markedCount} of {stats.total} marked)? Confirmed attendance history and the class roster will <strong>not</strong> be affected.
            </p>
          )}
        </div>

        <div className="modal-footer">
          {!confirmingDiscard ? (
            <div className="stack-sm" style={{ width: '100%' }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                onClick={() => {
                  setConfirmingDiscard(false);
                  onContinue(activeSession.id);
                }}
              >
                <Play size={17} /> Continue current attendance
              </button>
              <button
                type="button"
                className="btn btn-danger-outline"
                style={{ width: '100%' }}
                onClick={() => setConfirmingDiscard(true)}
              >
                <Trash2 size={17} /> Discard this attendance
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-outline"
                disabled={discarding}
                onClick={() => setConfirmingDiscard(false)}
              >
                Keep current attendance
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={discarding}
                onClick={() => void handleConfirmDiscard()}
              >
                <Trash2 size={16} />
                {discarding ? 'Discarding…' : 'Confirm discard'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
