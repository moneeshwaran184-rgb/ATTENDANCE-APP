import React, { useEffect, useState } from 'react';
import { ArrowLeft, Play, Users, X } from 'lucide-react';
import type { ClassGroup } from '../types';
import { getLocalDateStr, getLocalTimeStr } from '../lib/id';

interface StartAttendanceModalProps {
  open: boolean;
  cls: ClassGroup | null;
  studentCount: number;
  showBackToChooser?: boolean;
  onBack?: () => void;
  onClose: () => void;
  onStart: (meta: { subject: string; notes: string; dateStr: string; timeStr: string }) => void;
}

export const StartAttendanceModal: React.FC<StartAttendanceModalProps> = ({
  open,
  cls,
  studentCount,
  showBackToChooser = false,
  onBack,
  onClose,
  onStart,
}) => {
  const [subject, setSubject] = useState('');
  const [notes, setNotes] = useState('');
  const [dateStr, setDateStr] = useState(getLocalDateStr());
  const [timeStr, setTimeStr] = useState(getLocalTimeStr());

  useEffect(() => {
    if (open) {
      setSubject('');
      setNotes('');
      setDateStr(getLocalDateStr());
      setTimeStr(getLocalTimeStr());
    }
  }, [open, cls?.id]);

  if (!open || !cls) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="start-attendance-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-header">
          <div className="flex-row">
            <Users size={20} />
            <h2 id="start-attendance-title" className="modal-title">
              Ready to take attendance
            </h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <div className="card-tonal stack-sm">
            <div className="flex-between flex-wrap">
              <strong style={{ fontSize: '1.2rem' }}>{cls.name}</strong>
              <span className="chip present">
                {studentCount} student{studentCount === 1 ? '' : 's'}
              </span>
            </div>
            {cls.description && (
              <span className="text-sm text-muted">{cls.description}</span>
            )}
            <span className="text-sm text-muted">
              Only one unfinished attendance session can be active at a time across the app. Marking begins only after you press <strong>Start attendance</strong>.
            </span>
          </div>

          <div className="stack-sm">
            <label className="field">
              <span className="field-label">Subject (optional)</span>
              <input
                type="text"
                className="input"
                placeholder="e.g., Data Structures"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>

            <div className="form-grid">
              <label className="field">
                <span className="field-label">Date</span>
                <input
                  type="date"
                  className="input"
                  value={dateStr}
                  onChange={(e) => setDateStr(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">Time</span>
                <input
                  type="time"
                  className="input"
                  value={timeStr}
                  onChange={(e) => setTimeStr(e.target.value)}
                />
              </label>
            </div>

            <label className="field">
              <span className="field-label">Notes (optional)</span>
              <input
                type="text"
                className="input"
                placeholder="e.g., Morning section, Lab exam"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="modal-footer">
          {showBackToChooser && onBack ? (
            <button type="button" className="btn btn-outline" onClick={onBack}>
              <ArrowLeft size={16} /> Back
            </button>
          ) : (
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Cancel
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={studentCount === 0}
            onClick={() =>
              onStart({
                subject: subject.trim(),
                notes: notes.trim(),
                dateStr: dateStr || getLocalDateStr(),
                timeStr: timeStr || getLocalTimeStr(),
              })
            }
          >
            <Play size={17} /> Start attendance
          </button>
        </div>
      </div>
    </div>
  );
};
