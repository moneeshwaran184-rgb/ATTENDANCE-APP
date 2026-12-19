import React from 'react';
import { X } from 'lucide-react';
import type { ToastMessage } from '../types';

interface ToastHostProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastHost: React.FC<ToastHostProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-container" role="region" aria-label="Notifications" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone ?? 'info'}`} role="status">
          <span>{t.text}</span>
          <div className="flex-row">
            {t.onUndo && (
              <button
                type="button"
                className="toast-undo"
                onClick={() => {
                  t.onUndo?.();
                  onDismiss(t.id);
                }}
              >
                {t.undoLabel ?? 'Undo'}
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28, color: 'inherit' }}
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};
