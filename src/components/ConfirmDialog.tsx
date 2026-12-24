import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useBackHandler } from '../lib/backNavigation';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  children?: React.ReactNode;
  confirmLabel?: string;
  confirmVariant?: 'primary' | 'danger' | 'tonal';
  cancelLabel?: string;
  onConfirm?: () => void;
  onClose: () => void;
  footer?: React.ReactNode;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  children,
  confirmLabel = 'Confirm',
  confirmVariant = 'primary',
  cancelLabel = 'Cancel',
  onConfirm,
  onClose,
  footer,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useBackHandler(open, () => {
    onClose();
    return true;
  });

  if (!open) return null;

  const confirmClass =
    confirmVariant === 'danger'
      ? 'btn btn-danger'
      : confirmVariant === 'tonal'
        ? 'btn btn-tonal'
        : 'btn btn-primary';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-header">
          <h2 id="confirm-dialog-title" className="modal-title">
            {title}
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          {description && <p style={{ margin: 0, lineHeight: 1.5 }}>{description}</p>}
          {children}
        </div>

        <div className="modal-footer">
          {footer ?? (
            <>
              <button type="button" className="btn btn-outline" onClick={onClose}>
                {cancelLabel}
              </button>
              {onConfirm && (
                <button type="button" className={confirmClass} onClick={onConfirm}>
                  {confirmLabel}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
