import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { AttendanceMark, AttendanceSession, ClassSubject } from '../types';
import {
  getSessionStats,
  markRemainingAs,
  normalizeSubjectKey,
  setStudentMark,
  stepIndex,
  type ResolvedSubject,
} from '../lib/attendance';
import { combineLocalDateTimeToIso, formatReadableDate, formatReadableTime } from '../lib/id';
import { useAttendanceShortcuts } from '../hooks/useKeyboardShortcuts';
import { ConfirmDialog } from '../components/ConfirmDialog';

const CREATE_SUBJECT_OPTION = '__create_subject__';

interface TakeAttendanceScreenProps {
  session: AttendanceSession;
  classSubjects?: ResolvedSubject[];
  onCreateSubject?: (classId: string, name: string) => Promise<ClassSubject>;
  onUpdateSession: (next: AttendanceSession) => void;
  onDiscardSession: () => void;
  onProceedToReview: (session: AttendanceSession) => void;
}

export const TakeAttendanceScreen: React.FC<TakeAttendanceScreenProps> = ({
  session,
  classSubjects = [],
  onCreateSubject,
  onUpdateSession,
  onDiscardSession,
  onProceedToReview,
}) => {
  // Keep instant local state for 0 ms button feedback on slower Android CPUs,
  // and coalesce rapid IndexedDB writes every 180 ms (flushing immediately on exit/review).
  const [localSession, setLocalSession] = useState<AttendanceSession>(session);
  const pendingPersistRef = useRef<AttendanceSession | null>(null);
  const timerRef = useRef<number | null>(null);
  const onUpdateRef = useRef(onUpdateSession);
  onUpdateRef.current = onUpdateSession;

  // Sync only when switching to a different session ID
  useEffect(() => {
    setLocalSession(session);
  }, [session.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const flushPendingPersist = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pendingPersistRef.current) {
      const latest = pendingPersistRef.current;
      pendingPersistRef.current = null;
      onUpdateRef.current(latest);
    }
  }, []);

  const commitSessionUpdate = useCallback(
    (next: AttendanceSession, immediate = false) => {
      setLocalSession(next);
      pendingPersistRef.current = next;
      if (immediate) {
        flushPendingPersist();
        return;
      }
      if (timerRef.current === null) {
        timerRef.current = window.setTimeout(() => {
          flushPendingPersist();
        }, 180);
      }
    },
    [flushPendingPersist],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushPendingPersist();
    };
    window.addEventListener('pagehide', flushPendingPersist);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flushPendingPersist);
      document.removeEventListener('visibilitychange', onHide);
      flushPendingPersist();
    };
  }, [flushPendingPersist]);

  const [metaOpen, setMetaOpen] = useState(false);
  const [incompleteOpen, setIncompleteOpen] = useState(false);

  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [metaSubjectError, setMetaSubjectError] = useState<string | null>(null);
  const [subject, setSubject] = useState(localSession.subject);
  const [notes, setNotes] = useState(localSession.notes);
  const [dateStr, setDateStr] = useState(localSession.dateStr);
  const [timeStr, setTimeStr] = useState(localSession.timeStr);

  const total = localSession.rosterSnapshot.length;
  const safeIndex = stepIndex(localSession.currentIndex, 0, total);
  const student = localSession.rosterSnapshot[safeIndex];
  const currentMark = student ? localSession.marks[student.id] : undefined;

  const stats = useMemo(() => getSessionStats(localSession), [localSession]);
  const markedCount = stats.present + stats.absent;
  const progressPct = total > 0 ? Math.round((markedCount / total) * 100) : 0;

  const goPrev = useCallback(() => {
    const nextIdx = stepIndex(safeIndex, -1, total);
    if (nextIdx !== safeIndex) {
      commitSessionUpdate({
        ...localSession,
        currentIndex: nextIdx,
        updatedAt: new Date().toISOString(),
      });
    }
  }, [safeIndex, total, localSession, commitSessionUpdate]);

  const attemptFinish = useCallback(
    (targetSession: AttendanceSession) => {
      const targetStats = getSessionStats(targetSession);
      if (targetStats.unmarked > 0) {
        commitSessionUpdate(targetSession, true);
        setIncompleteOpen(true);
      } else {
        flushPendingPersist();
        onProceedToReview(targetSession);
      }
    },
    [commitSessionUpdate, flushPendingPersist, onProceedToReview],
  );

  const goNext = useCallback(() => {
    if (safeIndex >= total - 1) {
      attemptFinish(localSession);
      return;
    }
    commitSessionUpdate({
      ...localSession,
      currentIndex: safeIndex + 1,
      updatedAt: new Date().toISOString(),
    });
  }, [safeIndex, total, localSession, commitSessionUpdate, attemptFinish]);

  const handleMark = useCallback(
    (mark: AttendanceMark) => {
      if (!student) return;
      const markedSession = setStudentMark(localSession, student.id, mark);
      if (safeIndex < total - 1) {
        commitSessionUpdate({
          ...markedSession,
          currentIndex: safeIndex + 1,
        });
      } else {
        commitSessionUpdate(markedSession, true);
        const s = getSessionStats(markedSession);
        if (s.unmarked === 0) {
          onProceedToReview(markedSession);
        } else {
          setIncompleteOpen(true);
        }
      }
    },
    [student, localSession, safeIndex, total, commitSessionUpdate, onProceedToReview],
  );

  useAttendanceShortcuts({
    enabled: !metaOpen && !incompleteOpen && total > 0,
    onPrev: goPrev,
    onNext: goNext,
    onPresent: () => handleMark('present'),
    onAbsent: () => handleMark('absent'),
  });

  if (!student) {
    return (
      <div className="take-screen">
        <div className="empty-state">
          <h2 style={{ margin: 0 }}>This class has no students</h2>
          <p className="text-muted">Add students to the roster before taking attendance.</p>
          <button type="button" className="btn btn-primary" onClick={onDiscardSession}>
            Discard empty session
          </button>
        </div>
      </div>
    );
  }

  const spotlightClass =
    currentMark === 'present'
      ? 'student-spotlight marked-present'
      : currentMark === 'absent'
        ? 'student-spotlight marked-absent'
        : 'student-spotlight';

  return (
    <div className="take-screen">
      {/* Progress header */}
      <div className="take-progress-block">
        <div className="take-progress-top">
          <span>
            {safeIndex + 1} of {total}
          </span>
          <div className="flex-row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => {
                const matched =
                  (localSession.subjectId
                    ? classSubjects.find((s) => s.id === localSession.subjectId)
                    : undefined) ??
                  (localSession.subject.trim()
                    ? classSubjects.find(
                        (s) =>
                          normalizeSubjectKey(s.name) ===
                          normalizeSubjectKey(localSession.subject),
                      )
                    : undefined);
                setSelectedSubjectId(
                  matched?.id ?? classSubjects[0]?.id ?? CREATE_SUBJECT_OPTION,
                );
                setNewSubjectName('');
                setMetaSubjectError(null);
                setSubject(localSession.subject);
                setNotes(localSession.notes);
                setDateStr(localSession.dateStr);
                setTimeStr(localSession.timeStr);
                setMetaOpen(true);
              }}
              title="Edit subject, date, time, or notes"
            >
              <SlidersHorizontal size={15} /> Details
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger-outline"
              onClick={() => {
                flushPendingPersist();
                onDiscardSession();
              }}
            >
              <Trash2 size={15} /> Discard
            </button>
          </div>
        </div>

        <div
          className="progress-track"
          role="progressbar"
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Attendance progress"
        >
          <div className="progress-fill" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="flex-between flex-wrap" style={{ gap: 8 }}>
          <div className="take-stats-row">
            <span className="chip present">
              <Check size={13} /> {stats.present} Present
            </span>
            <span className="chip absent">
              <X size={13} /> {stats.absent} Absent
            </span>
            {stats.unmarked > 0 && <span className="chip">{stats.unmarked} left</span>}
          </div>
          <span className="text-sm text-muted">
            {localSession.subject ? `${localSession.subject} • ` : ''}
            {formatReadableDate(localSession.dateStr)} {formatReadableTime(localSession.timeStr)}
          </span>
        </div>
      </div>

      {/* Prominent single student card */}
      <section className={spotlightClass} aria-live="polite" aria-label="Current student">
        <span className="student-index-badge">
          Student {safeIndex + 1} of {total}
        </span>

        <h2 className="student-spotlight-name">{student.name}</h2>

        {(student.rollNumber || student.studentId) && (
          <div className="student-spotlight-meta">
            {student.rollNumber && <span>Roll #{student.rollNumber}</span>}
            {student.rollNumber && student.studentId && <span>•</span>}
            {student.studentId && <span>ID {student.studentId}</span>}
          </div>
        )}

        <div style={{ minHeight: 34, display: 'flex', alignItems: 'center' }}>
          {currentMark === 'present' ? (
            <span className="chip present" style={{ fontSize: '0.9rem', padding: '6px 14px' }}>
              <CheckCircle2 size={16} /> Currently marked Present
            </span>
          ) : currentMark === 'absent' ? (
            <span className="chip absent" style={{ fontSize: '0.9rem', padding: '6px 14px' }}>
              <X size={16} /> Currently marked Absent
            </span>
          ) : (
            <span className="chip" style={{ fontSize: '0.88rem', padding: '6px 14px' }}>
              Not marked yet
            </span>
          )}
        </div>
      </section>

      {/* Thumb-reachable bottom controls */}
      <div className="take-decision-dock">
        <div className="decision-grid">
          <button
            type="button"
            className={`decision-btn present ${currentMark === 'present' ? 'selected' : ''}`}
            onClick={() => handleMark('present')}
            aria-pressed={currentMark === 'present'}
          >
            <Check size={28} strokeWidth={2.8} />
            <span>Present</span>
            <span className="decision-shortcut">Key: P</span>
          </button>

          <button
            type="button"
            className={`decision-btn absent ${currentMark === 'absent' ? 'selected' : ''}`}
            onClick={() => handleMark('absent')}
            aria-pressed={currentMark === 'absent'}
          >
            <X size={28} strokeWidth={2.8} />
            <span>Absent</span>
            <span className="decision-shortcut">Key: A</span>
          </button>
        </div>

        <div className="take-nav-row">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={safeIndex === 0}
            onClick={goPrev}
          >
            <ArrowLeft size={18} />
            Back
          </button>

          <button
            type="button"
            className="btn btn-tonal"
            onClick={() => attemptFinish(localSession)}
          >
            {stats.unmarked === 0 ? 'Review & confirm' : `Finish (${stats.unmarked} left)`}
          </button>

          <button type="button" className="btn btn-secondary" onClick={goNext}>
            {safeIndex >= total - 1 ? 'Review' : 'Next'}
            <ArrowRight size={18} />
          </button>
        </div>

        <p className="kbd-hint" style={{ margin: 0 }}>
          Keyboard shortcuts: ← Previous • → Next • P Present • A Absent
        </p>
      </div>

      {/* Session metadata / backdate override dialog */}
      <ConfirmDialog
        open={metaOpen}
        title="Session details"
        description="Set the subject, notes, or override the attendance date and time if recording a past class."
        confirmLabel="Save details"
        onClose={() => setMetaOpen(false)}
        onConfirm={() => {
          void (async () => {
            let nextSubjectId: string | undefined;
            let nextSubjectName = '';

            if (classSubjects.length > 0 || onCreateSubject) {
              if (selectedSubjectId === CREATE_SUBJECT_OPTION) {
                const clean = newSubjectName.trim().replace(/\s+/g, ' ');
                if (!clean) {
                  setMetaSubjectError('Please enter a subject name (e.g., Math or English).');
                  return;
                }
                if (onCreateSubject) {
                  const created = await onCreateSubject(localSession.classId, clean);
                  nextSubjectId = created.id;
                  nextSubjectName = created.name;
                }
              } else if (selectedSubjectId) {
                const matched = classSubjects.find((s) => s.id === selectedSubjectId);
                if (matched) {
                  if (matched.isLegacy && onCreateSubject) {
                    const promoted = await onCreateSubject(localSession.classId, matched.name);
                    nextSubjectId = promoted.id;
                    nextSubjectName = promoted.name;
                  } else {
                    nextSubjectId = matched.isLegacy ? undefined : matched.id;
                    nextSubjectName = matched.name;
                  }
                }
              }
            } else {
              nextSubjectName = subject.trim();
              nextSubjectId = localSession.subjectId;
            }

            if (!nextSubjectName.trim()) {
              setMetaSubjectError('Please select or create a subject.');
              return;
            }

            commitSessionUpdate(
              {
                ...localSession,
                subjectId: nextSubjectId,
                subject: nextSubjectName,
                notes: notes.trim(),
                dateStr: dateStr || localSession.dateStr,
                timeStr: timeStr || localSession.timeStr,
                timestampIso: combineLocalDateTimeToIso(
                  dateStr || localSession.dateStr,
                  timeStr || localSession.timeStr,
                ),
                updatedAt: new Date().toISOString(),
              },
              true,
            );
            setMetaOpen(false);
          })();
        }}
      >
        <div className="stack-sm">
          {classSubjects.length > 0 || onCreateSubject ? (
            <div className="field">
              <label className="field-label" htmlFor="take-details-subject">
                Subject
              </label>
              <select
                id="take-details-subject"
                className="select"
                value={selectedSubjectId}
                onChange={(e) => {
                  setSelectedSubjectId(e.target.value);
                  setMetaSubjectError(null);
                }}
              >
                {classSubjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
                {onCreateSubject && (
                  <option value={CREATE_SUBJECT_OPTION}>+ Create new subject…</option>
                )}
              </select>
              {selectedSubjectId === CREATE_SUBJECT_OPTION && (
                <input
                  type="text"
                  className="input"
                  aria-label="New subject name"
                  placeholder="e.g., Math, English"
                  value={newSubjectName}
                  onChange={(e) => {
                    setNewSubjectName(e.target.value);
                    setMetaSubjectError(null);
                  }}
                />
              )}
              {metaSubjectError && (
                <span className="text-sm" style={{ color: 'var(--color-absent)' }} role="alert">
                  {metaSubjectError}
                </span>
              )}
            </div>
          ) : (
            <label className="field">
              <span className="field-label">Subject</span>
              <input
                type="text"
                className="input"
                placeholder="e.g., Operating Systems"
                value={subject}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setMetaSubjectError(null);
                }}
              />
              {metaSubjectError && (
                <span className="text-sm" style={{ color: 'var(--color-absent)' }} role="alert">
                  {metaSubjectError}
                </span>
              )}
            </label>
          )}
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
              placeholder="e.g., Lab exam, morning section"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>
        </div>
      </ConfirmDialog>

      {/* Incomplete-session safety dialog */}
      <ConfirmDialog
        open={incompleteOpen}
        title={`${stats.unmarked} student${stats.unmarked === 1 ? '' : 's'} not marked yet`}
        onClose={() => setIncompleteOpen(false)}
        footer={
          <div className="stack-sm" style={{ width: '100%' }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%' }}
              onClick={() => {
                const firstUnmarked = stats.unmarkedIndices[0] ?? 0;
                commitSessionUpdate({ ...localSession, currentIndex: firstUnmarked }, true);
                setIncompleteOpen(false);
              }}
            >
              Go back and finish unmarked
            </button>
            <button
              type="button"
              className="btn btn-tonal"
              style={{ width: '100%' }}
              onClick={() => {
                setIncompleteOpen(false);
                flushPendingPersist();
                onProceedToReview(localSession);
              }}
            >
              Review unmarked list
            </button>
            <button
              type="button"
              className="btn btn-danger-outline"
              style={{ width: '100%' }}
              onClick={() => {
                const completed = markRemainingAs(localSession, 'absent');
                setIncompleteOpen(false);
                commitSessionUpdate(completed, true);
                onProceedToReview(completed);
              }}
            >
              Mark remaining {stats.unmarked} as absent
            </button>
          </div>
        }
      >
        <div className="banner warn" style={{ marginBottom: 0 }}>
          <AlertTriangle size={18} />
          <div className="banner-body">
            We will not assume unmarked students are absent. Choose how you would like to proceed before reviewing and confirming this session.
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
};
