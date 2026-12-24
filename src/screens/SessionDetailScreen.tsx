import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  Check,
  Download,
  Trash2,
  X,
} from 'lucide-react';
import type { AttendanceSession, ClassSubject } from '../types';
import {
  exportSessionToCsv,
  getSessionStats,
  normalizeSubjectKey,
  triggerTextDownload,
  type ResolvedSubject,
} from '../lib/attendance';
import { formatReadableDate, formatReadableTime, sanitizeFilenameSegment } from '../lib/id';
import { ConfirmDialog } from '../components/ConfirmDialog';

const CREATE_SUBJECT_OPTION = '__create_subject__';

const ExportAttendanceModal = lazy(() =>
  import('../components/ExportAttendanceModal').then((m) => ({
    default: m.ExportAttendanceModal,
  })),
);

interface SessionDetailScreenProps {
  session: AttendanceSession;
  classSubjects?: ResolvedSubject[];
  onCreateSubject?: (classId: string, name: string) => Promise<ClassSubject>;
  onBack: () => void;
  onUpdateSession: (next: AttendanceSession) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onExportBackup: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const SessionDetailScreen: React.FC<SessionDetailScreenProps> = ({
  session,
  classSubjects = [],
  onCreateSubject,
  onBack,
  onUpdateSession,
  onDeleteSession,
  onExportBackup,
  onNotify,
}) => {
  const [tab, setTab] = useState<'absent' | 'present' | 'all'>('absent');
  const [pdfOpen, setPdfOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [assignError, setAssignError] = useState<string | null>(null);

  const stats = useMemo(() => getSessionStats(session), [session]);

  const handleExportCsv = () => {
    const csv = exportSessionToCsv(session);
    const filename = `${sanitizeFilenameSegment(session.classNameSnapshot, 'Class')}_${session.dateStr}.csv`;
    triggerTextDownload(filename, csv);
    onNotify(`Exported ${filename}`);
  };

  const shownStudents =
    tab === 'absent'
      ? stats.absentees
      : tab === 'present'
        ? stats.presentStudents
        : session.rosterSnapshot;

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            style={{ marginBottom: 10 }}
            onClick={onBack}
          >
            <ArrowLeft size={16} /> Back to history
          </button>
          <h2 className="page-title">{session.classNameSnapshot}</h2>
          <p className="page-subtitle">
            {session.subject || 'Unassigned (General)'} •{' '}
            <Calendar size={14} style={{ verticalAlign: -2, marginRight: 3 }} />
            {formatReadableDate(session.dateStr)} at {formatReadableTime(session.timeStr)}
          </p>
        </div>

        <div className="flex-row flex-wrap">
          {onCreateSubject && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                const matched =
                  (session.subjectId
                    ? classSubjects.find((s) => s.id === session.subjectId)
                    : undefined) ??
                  (session.subject.trim()
                    ? classSubjects.find(
                        (s) =>
                          normalizeSubjectKey(s.name) ===
                          normalizeSubjectKey(session.subject),
                      )
                    : undefined);
                setSelectedSubjectId(matched?.id ?? (classSubjects.length > 0 ? classSubjects[0].id : CREATE_SUBJECT_OPTION));
                setNewSubjectName('');
                setAssignError(null);
                setAssignOpen(true);
              }}
            >
              <BookOpen size={17} /> {session.subject.trim() ? 'Change subject' : 'Assign subject'}
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={() => setPdfOpen(true)}>
            <Download size={17} /> Export attendance
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleExportCsv}>
            <Download size={17} /> Quick CSV
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ color: 'var(--color-absent)' }}
            title="Delete session"
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 size={18} />
          </button>
        </div>
      </div>

      {session.notes && (
        <div className="card-tonal text-sm">
          <strong>Session notes:</strong> {session.notes}
        </div>
      )}

      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-value" style={{ color: 'var(--color-present)' }}>
            {stats.present}
          </span>
          <span className="stat-label">Present</span>
        </div>
        <div className="stat-card">
          <span className="stat-value" style={{ color: 'var(--color-absent)' }}>
            {stats.absent}
          </span>
          <span className="stat-label">Absent</span>
        </div>
        <div className="stat-card">
          <span className="stat-value">{stats.total}</span>
          <span className="stat-label">Roster snapshot</span>
        </div>
      </div>

      <p className="field-hint" style={{ margin: 0 }}>
        This record stores a frozen snapshot of the roster from when attendance was confirmed. Later roster edits do not rewrite it.
      </p>

      <div className="tabs" style={{ maxWidth: 420 }}>
        <button
          type="button"
          className={`tab-btn ${tab === 'absent' ? 'active' : ''}`}
          onClick={() => setTab('absent')}
        >
          Absent ({stats.absent})
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'present' ? 'active' : ''}`}
          onClick={() => setTab('present')}
        >
          Present ({stats.present})
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'all' ? 'active' : ''}`}
          onClick={() => setTab('all')}
        >
          All ({stats.total})
        </button>
      </div>

      {shownStudents.length === 0 ? (
        <div className="card-tonal" style={{ textAlign: 'center', padding: 28 }}>
          {tab === 'absent'
            ? 'Zero absentees — everyone marked was Present!'
            : 'No students in this group.'}
        </div>
      ) : (
        <div className="list-stack">
          {shownStudents.map((stu, idx) => {
            const mark = session.marks[stu.id];
            return (
              <div key={stu.id} className="list-row">
                <div className="chip" style={{ minWidth: 34, justifyContent: 'center' }}>
                  {idx + 1}
                </div>
                <div className="list-row-main">
                  <p className="list-row-title">{stu.name}</p>
                  <p className="list-row-sub text-mono">
                    {stu.rollNumber ? `Roll ${stu.rollNumber}` : 'No roll no.'}
                    {stu.studentId ? ` • ID ${stu.studentId}` : ''}
                  </p>
                </div>
                {mark === 'present' ? (
                  <span className="chip present">
                    <Check size={13} /> Present
                  </span>
                ) : mark === 'absent' ? (
                  <span className="chip absent">
                    <X size={13} /> Absent
                  </span>
                ) : (
                  <span className="chip">Unmarked</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {pdfOpen && (
        <Suspense
          fallback={
            <div className="modal-backdrop" role="status">
              <div className="card" style={{ padding: '20px 26px' }}>Loading export options…</div>
            </div>
          }
        >
          <ExportAttendanceModal
            open={pdfOpen}
            session={session}
            onClose={() => setPdfOpen(false)}
            onExported={(filename, _fmt, meta) => {
              void onUpdateSession({
                ...session,
                subject: meta.subject,
                dateStr: meta.dateStr,
                timeStr: meta.timeStr,
                notes: meta.notes,
                updatedAt: new Date().toISOString(),
              });
              onNotify(`Exported ${filename}`);
            }}
          />
        </Suspense>
      )}

      <ConfirmDialog
        open={assignOpen}
        title={session.subject.trim() ? 'Change session subject' : 'Assign subject to session'}
        description="Assigning a subject organizes this saved session under that subject's history. Attendance marks, dates, and the frozen student snapshot remain untouched."
        confirmLabel="Save subject"
        onClose={() => setAssignOpen(false)}
        onConfirm={() => {
          void (async () => {
            setAssignError(null);
            let nextSubjectId: string | undefined;
            let nextSubjectName = '';

            if (selectedSubjectId === CREATE_SUBJECT_OPTION) {
              const clean = newSubjectName.trim().replace(/\s+/g, ' ');
              if (!clean) {
                setAssignError('Please enter a subject name.');
                return;
              }
              if (onCreateSubject) {
                const created = await onCreateSubject(session.classId, clean);
                nextSubjectId = created.id;
                nextSubjectName = created.name;
              }
            } else if (selectedSubjectId) {
              const matched = classSubjects.find((s) => s.id === selectedSubjectId);
              if (matched) {
                if (matched.isLegacy && onCreateSubject) {
                  const promoted = await onCreateSubject(session.classId, matched.name);
                  nextSubjectId = promoted.id;
                  nextSubjectName = promoted.name;
                } else {
                  nextSubjectId = matched.isLegacy ? undefined : matched.id;
                  nextSubjectName = matched.name;
                }
              }
            }

            await onUpdateSession({
              ...session,
              subjectId: nextSubjectId,
              subject: nextSubjectName,
              updatedAt: new Date().toISOString(),
            });
            setAssignOpen(false);
            onNotify(
              nextSubjectName
                ? `Session assigned to "${nextSubjectName}".`
                : 'Session set to Unassigned (General).',
            );
          })();
        }}
      >
        <div className="stack-sm">
          <label className="field">
            <span className="field-label">Subject</span>
            <select
              className="select"
              value={selectedSubjectId}
              onChange={(e) => {
                setSelectedSubjectId(e.target.value);
                setAssignError(null);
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
              <option value="">Unassigned (General)</option>
            </select>
          </label>
          {selectedSubjectId === CREATE_SUBJECT_OPTION && (
            <input
              type="text"
              className="input"
              placeholder="e.g., Math, English"
              value={newSubjectName}
              onChange={(e) => {
                setNewSubjectName(e.target.value);
                setAssignError(null);
              }}
            />
          )}
          {assignError && (
            <span className="text-sm" style={{ color: 'var(--color-absent)' }} role="alert">
              {assignError}
            </span>
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete this attendance session?"
        onClose={() => setDeleteOpen(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ marginRight: 'auto' }}
              onClick={() => void onExportBackup()}
            >
              <Download size={14} /> Export backup first
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                void onDeleteSession(session.id).then(() => {
                  setDeleteOpen(false);
                  onBack();
                });
              }}
            >
              <Trash2 size={15} /> Delete session
            </button>
          </>
        }
      >
        <p style={{ margin: 0, lineHeight: 1.55 }}>
          Delete the confirmed attendance record for <strong>{session.classNameSnapshot}</strong> on{' '}
          <strong>{formatReadableDate(session.dateStr)}</strong> at{' '}
          <strong>{formatReadableTime(session.timeStr)}</strong>? Only this session record will be removed — the class, its student roster, and all other attendance history will stay intact.
        </p>
      </ConfirmDialog>
    </div>
  );
};
