import React, { useState } from 'react';
import { AlertTriangle, Download, Trash2 } from 'lucide-react';
import type { ClassGroup } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface DeleteClassDialogProps {
  open: boolean;
  cls: ClassGroup | null;
  studentCount: number;
  confirmedSessionCount: number;
  hasActiveDraft: boolean;
  onClose: () => void;
  onConfirmDelete: (classId: string) => Promise<void>;
  onExportBackup?: () => Promise<void>;
}

export const DeleteClassDialog: React.FC<DeleteClassDialogProps> = ({
  open,
  cls,
  studentCount,
  confirmedSessionCount,
  hasActiveDraft,
  onClose,
  onConfirmDelete,
  onExportBackup,
}) => {
  const [deleting, setDeleting] = useState(false);

  if (!open || !cls) return null;

  const handleConfirm = async () => {
    setDeleting(true);
    try {
      await onConfirmDelete(cls.id);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <ConfirmDialog
      open={open}
      title={`Delete "${cls.name}"?`}
      onClose={() => {
        if (!deleting) onClose();
      }}
      footer={
        <>
          {onExportBackup && (
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ marginRight: 'auto' }}
              disabled={deleting}
              onClick={() => void onExportBackup()}
            >
              <Download size={14} /> Export backup first
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline"
            disabled={deleting}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={deleting}
            onClick={() => void handleConfirm()}
          >
            <Trash2 size={15} />
            {deleting ? 'Deleting…' : 'Delete class permanently'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="banner error" style={{ marginBottom: 0 }}>
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="banner-body">
            This permanently deletes <strong>{cls.name}</strong> along with its current roster and attendance history. This action cannot be undone.
          </div>
        </div>

        <ul className="text-sm" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.65 }}>
          <li>
            <strong>Current roster:</strong> {studentCount} student
            {studentCount === 1 ? '' : 's'} will be removed.
          </li>
          <li>
            <strong>Confirmed attendance history:</strong>{' '}
            {confirmedSessionCount === 0 ? (
              'No confirmed sessions exist for this class.'
            ) : (
              <>
                <strong>
                  {confirmedSessionCount} confirmed session
                  {confirmedSessionCount === 1 ? '' : 's'}
                </strong>{' '}
                will be permanently deleted.
              </>
            )}
          </li>
          {hasActiveDraft && (
            <li>
              <strong>Active unfinished attendance:</strong> The in-progress attendance draft for{' '}
              <strong>{cls.name}</strong> will also be permanently discarded and the session lock cleared.
            </li>
          )}
          <li>
            Other classes, their rosters, and their attendance history will <strong>not</strong> be affected.
          </li>
        </ul>
      </div>
    </ConfirmDialog>
  );
};
