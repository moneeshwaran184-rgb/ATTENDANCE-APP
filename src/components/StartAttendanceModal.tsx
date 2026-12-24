import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Play, Plus, Users, X } from 'lucide-react';
import type { ClassGroup, ClassSubject } from '../types';
import {
  normalizeSubjectKey,
  type ResolvedSubject,
} from '../lib/attendance';
import { getLocalDateStr, getLocalTimeStr } from '../lib/id';
import { useBackHandler } from '../lib/backNavigation';

const CREATE_SUBJECT_OPTION = '__create_subject__';

interface StartAttendanceModalProps {
  open: boolean;
  cls: ClassGroup | null;
  studentCount: number;
  subjects: ResolvedSubject[];
  defaultSubjectId?: string | null;
  showBackToChooser?: boolean;
  onBack?: () => void;
  onClose: () => void;
  onCreateSubject: (classId: string, name: string) => Promise<ClassSubject>;
  onStart: (meta: {
    subjectId?: string;
    subject: string;
    notes: string;
    dateStr: string;
    timeStr: string;
  }) => void;
}

export const StartAttendanceModal: React.FC<StartAttendanceModalProps> = ({
  open,
  cls,
  studentCount,
  subjects,
  defaultSubjectId = null,
  showBackToChooser = false,
  onBack,
  onClose,
  onCreateSubject,
  onStart,
}) => {
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [creatingSubject, setCreatingSubject] = useState(false);
  const [notes, setNotes] = useState('');
  const [dateStr, setDateStr] = useState(getLocalDateStr());
  const [timeStr, setTimeStr] = useState(getLocalTimeStr());

  const wasOpenForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open || !cls) {
      wasOpenForRef.current = null;
      return;
    }
    const openKey = `${cls.id}:${defaultSubjectId ?? ''}`;
    if (wasOpenForRef.current === openKey) return;
    // Reset only when first opening the modal for a given class (not when creating a subject inline)
    if (wasOpenForRef.current?.startsWith(`${cls.id}:`)) return;
    wasOpenForRef.current = openKey;

    if (defaultSubjectId && subjects.some((s) => s.id === defaultSubjectId)) {
      setSelectedSubjectId(defaultSubjectId);
    } else if (subjects.length > 0) {
      setSelectedSubjectId(subjects[0].id);
    } else {
      setSelectedSubjectId(CREATE_SUBJECT_OPTION);
    }
    setNewSubjectName('');
    setSubjectError(null);
    setCreatingSubject(false);
    setNotes('');
    setDateStr(getLocalDateStr());
    setTimeStr(getLocalTimeStr());
  }, [open, cls, defaultSubjectId, subjects]);

  useBackHandler(open && Boolean(cls), () => {
    if (creatingSubject) return true;
    if (showBackToChooser && onBack) {
      onBack();
    } else {
      onClose();
    }
    return true;
  });

  if (!open || !cls) return null;

  const handleAddInlineSubject = async () => {
    const clean = newSubjectName.trim().replace(/\s+/g, ' ');
    if (!clean) {
      setSubjectError('Please enter a subject name (e.g., Math or English).');
      return;
    }
    setSubjectError(null);
    setCreatingSubject(true);
    try {
      const existingByKey = subjects.find(
        (s) => !s.isLegacy && normalizeSubjectKey(s.name) === normalizeSubjectKey(clean),
      );
      if (existingByKey) {
        setSelectedSubjectId(existingByKey.id);
        setNewSubjectName('');
        return;
      }
      const created = await onCreateSubject(cls.id, clean);
      setSelectedSubjectId(created.id);
      setNewSubjectName('');
    } catch (err) {
      setSubjectError(err instanceof Error ? err.message : 'Could not create subject.');
    } finally {
      setCreatingSubject(false);
    }
  };

  const handleStartClick = async () => {
    setSubjectError(null);
    let finalSubjectId: string | undefined;
    let finalSubjectName = '';

    if (selectedSubjectId === CREATE_SUBJECT_OPTION) {
      const clean = newSubjectName.trim().replace(/\s+/g, ' ');
      if (!clean) {
        setSubjectError('Please enter a subject name (e.g., Math or English) before starting attendance.');
        return;
      }
      setCreatingSubject(true);
      try {
        const created = await onCreateSubject(cls.id, clean);
        finalSubjectId = created.id;
        finalSubjectName = created.name;
      } catch (err) {
        setSubjectError(err instanceof Error ? err.message : 'Could not create subject.');
        setCreatingSubject(false);
        return;
      } finally {
        setCreatingSubject(false);
      }
    } else if (selectedSubjectId) {
      const matched = subjects.find((s) => s.id === selectedSubjectId);
      if (matched) {
        if (matched.isLegacy) {
          setCreatingSubject(true);
          try {
            const promoted = await onCreateSubject(cls.id, matched.name);
            finalSubjectId = promoted.id;
            finalSubjectName = promoted.name;
          } catch {
            finalSubjectName = matched.name;
          } finally {
            setCreatingSubject(false);
          }
        } else {
          finalSubjectId = matched.id;
          finalSubjectName = matched.name;
        }
      }
    }

    if (!finalSubjectName.trim()) {
      setSubjectError('Please select or create a subject before starting attendance.');
      return;
    }

    onStart({
      subjectId: finalSubjectId,
      subject: finalSubjectName,
      notes: notes.trim(),
      dateStr: dateStr || getLocalDateStr(),
      timeStr: timeStr || getLocalTimeStr(),
    });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="start-attendance-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !creatingSubject) onClose();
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
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
            disabled={creatingSubject}
          >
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
              The roster is shared across all subjects. Only one unfinished attendance session can be active at a time across the app. Marking begins only after you press <strong>Start attendance</strong>.
            </span>
          </div>

          <div className="stack-sm">
            <div className="field">
              <label className="field-label" htmlFor="start-subject-select">
                Subject
              </label>
              <div className="subject-select-row">
                <select
                  id="start-subject-select"
                  className="select"
                  value={selectedSubjectId}
                  onChange={(e) => {
                    setSelectedSubjectId(e.target.value);
                    setSubjectError(null);
                  }}
                >
                  {subjects.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                  <option value={CREATE_SUBJECT_OPTION}>+ Create new subject…</option>
                </select>
                {selectedSubjectId !== CREATE_SUBJECT_OPTION && (
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => {
                      setSelectedSubjectId(CREATE_SUBJECT_OPTION);
                      setSubjectError(null);
                    }}
                  >
                    <Plus size={15} /> New subject
                  </button>
                )}
              </div>

              {selectedSubjectId === CREATE_SUBJECT_OPTION && (
                <div className="subject-create-inline" style={{ marginTop: 4 }}>
                  <input
                    type="text"
                    className="input"
                    placeholder="e.g., Math, English"
                    aria-label="New subject name"
                    value={newSubjectName}
                    onChange={(e) => {
                      setNewSubjectName(e.target.value);
                      setSubjectError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddInlineSubject();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={creatingSubject}
                    onClick={() => void handleAddInlineSubject()}
                  >
                    <Plus size={16} /> Add
                  </button>
                </div>
              )}

              {subjectError && (
                <span className="text-sm" style={{ color: 'var(--color-absent)' }} role="alert">
                  {subjectError}
                </span>
              )}

              {selectedSubjectId === CREATE_SUBJECT_OPTION && (
                <span className="field-hint">
                  Enter a subject name to save it for this class so you can pick it quickly next time.
                </span>
              )}
            </div>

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
            <button
              type="button"
              className="btn btn-outline"
              disabled={creatingSubject}
              onClick={onBack}
            >
              <ArrowLeft size={16} /> Back
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-outline"
              disabled={creatingSubject}
              onClick={onClose}
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={studentCount === 0 || creatingSubject}
            onClick={() => void handleStartClick()}
          >
            <Play size={17} /> {creatingSubject ? 'Starting…' : 'Start attendance'}
          </button>
        </div>
      </div>
    </div>
  );
};
