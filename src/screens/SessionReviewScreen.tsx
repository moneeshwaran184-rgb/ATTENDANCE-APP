import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { AttendanceSession } from '../types';
import { getSessionStats, markRemainingAs, setStudentMark } from '../lib/attendance';
import { formatReadableDate, formatReadableTime } from '../lib/id';
import { ConfirmDialog } from '../components/ConfirmDialog';

const ExportAttendanceModal = lazy(() =>
  import('../components/ExportAttendanceModal').then((m) => ({
    default: m.ExportAttendanceModal,
  })),
);

interface SessionReviewScreenProps {
  session: AttendanceSession;
  onUpdateSession: (next: AttendanceSession) => void;
  onBackToMarking: (index?: number) => void;
  onConfirmSession: (confirmed: AttendanceSession) => Promise<void>;
  onDoneAfterConfirm: (sessionId: string) => void;
  onNotify: (msg: string) => void;
}

export const SessionReviewScreen: React.FC<SessionReviewScreenProps> = ({
  session,
  onUpdateSession,
  onBackToMarking,
  onConfirmSession,
  onDoneAfterConfirm,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [isConfirmed, setIsConfirmed] = useState(session.status === 'confirmed');
  const [askPdfOpen, setAskPdfOpen] = useState(false);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [unmarkedPromptOpen, setUnmarkedPromptOpen] = useState(false);

  const stats = useMemo(() => getSessionStats(session), [session]);

  const filteredAbsentees = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return stats.absentees;
    return stats.absentees.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.rollNumber.toLowerCase().includes(q) ||
        s.studentId.toLowerCase().includes(q),
    );
  }, [stats.absentees, search]);

  const unmarkedStudents = useMemo(
    () => stats.unmarkedIndices.map((i) => ({ student: session.rosterSnapshot[i], index: i })),
    [stats.unmarkedIndices, session.rosterSnapshot],
  );

  const handleConfirm = async () => {
    if (stats.unmarked > 0) {
      setUnmarkedPromptOpen(true);
      return;
    }
    setConfirming(true);
    try {
      const nowIso = new Date().toISOString();
      const confirmed: AttendanceSession = {
        ...session,
        status: 'confirmed',
        confirmedAt: nowIso,
        updatedAt: nowIso,
      };
      await onConfirmSession(confirmed);
      setIsConfirmed(true);
      setAskPdfOpen(true);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="stack-md" style={{ maxWidth: 760, margin: '0 auto' }}>
      <div className="page-header">
        <div>
          {!isConfirmed && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              style={{ marginBottom: 10 }}
              onClick={() => onBackToMarking(session.currentIndex)}
            >
              <ArrowLeft size={16} /> Back to roll call
            </button>
          )}
          <h2 className="page-title">
            {isConfirmed ? 'Attendance saved!' : 'Review before confirming'}
          </h2>
          <p className="page-subtitle">
            {session.classNameSnapshot}
            {session.subject ? ` • ${session.subject}` : ''} • {formatReadableDate(session.dateStr)}{' '}
            at {formatReadableTime(session.timeStr)}
          </p>
        </div>

        {isConfirmed && (
          <span className="chip present" style={{ padding: '8px 14px', fontSize: '0.88rem' }}>
            <CheckCircle2 size={16} /> Confirmed offline
          </span>
        )}
      </div>

      {/* Counts summary */}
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
          <span
            className="stat-value"
            style={{ color: stats.unmarked > 0 ? 'var(--color-warn)' : undefined }}
          >
            {stats.unmarked}
          </span>
          <span className="stat-label">Unmarked</span>
        </div>
      </div>

      {/* Unmarked warning */}
      {!isConfirmed && unmarkedStudents.length > 0 && (
        <section className="card-tonal stack-sm">
          <div className="flex-between flex-wrap">
            <h3 className="section-title" style={{ margin: 0, color: 'var(--color-warn)' }}>
              <AlertTriangle size={18} />
              Unmarked students ({unmarkedStudents.length})
            </h3>
            <button
              type="button"
              className="btn btn-sm btn-danger-outline"
              onClick={() => onUpdateSession(markRemainingAs(session, 'absent'))}
            >
              Mark all remaining absent
            </button>
          </div>
          <div className="list-stack">
            {unmarkedStudents.map(({ student, index }) => (
              <div key={student.id} className="list-row" style={{ flexWrap: 'wrap' }}>
                <div className="list-row-main">
                  <p className="list-row-title">{student.name}</p>
                  <p className="list-row-sub text-mono">
                    #{index + 1}
                    {student.rollNumber ? ` • Roll ${student.rollNumber}` : ''}
                    {student.studentId ? ` • ID ${student.studentId}` : ''}
                  </p>
                </div>
                <div className="flex-row">
                  <button
                    type="button"
                    className="btn btn-sm btn-present"
                    onClick={() => onUpdateSession(setStudentMark(session, student.id, 'present'))}
                  >
                    <Check size={14} /> Present
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-absent"
                    onClick={() => onUpdateSession(setStudentMark(session, student.id, 'absent'))}
                  >
                    <X size={14} /> Absent
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Absentee verification list */}
      <section className="card stack-md">
        <div className="flex-between flex-wrap">
          <h3 className="section-title" style={{ margin: 0 }}>
            Absent students ({stats.absent})
          </h3>
          {stats.absent > 0 && (
            <div className="search-box" style={{ maxWidth: 260 }}>
              <Search size={16} />
              <input
                type="search"
                className="input"
                style={{ minHeight: 38 }}
                placeholder="Search absentees…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          )}
        </div>

        {stats.absentees.length === 0 ? (
          <div className="banner success" style={{ marginBottom: 0 }}>
            <Sparkles size={20} />
            <div className="banner-body">
              <strong>Zero absentees!</strong> Everyone marked in this session ({stats.present} of{' '}
              {stats.total}) is Present.
            </div>
          </div>
        ) : filteredAbsentees.length === 0 ? (
          <p className="text-muted" style={{ margin: 0 }}>
            No absent students match &quot;{search}&quot;.
          </p>
        ) : (
          <div className="list-stack">
            {filteredAbsentees.map((stu) => (
              <div key={stu.id} className="list-row" style={{ flexWrap: 'wrap' }}>
                <div className="list-row-main">
                  <p className="list-row-title">{stu.name}</p>
                  <p className="list-row-sub text-mono">
                    {stu.rollNumber ? `Roll ${stu.rollNumber}` : 'No roll no.'}
                    {stu.studentId ? ` • ID ${stu.studentId}` : ''}
                  </p>
                </div>
                {!isConfirmed ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => onUpdateSession(setStudentMark(session, stu.id, 'present'))}
                  >
                    <Check size={14} /> Mark Present
                  </button>
                ) : (
                  <span className="chip absent">Absent</span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Primary confirmation or post-confirmation actions */}
      <div className="flex-between flex-wrap" style={{ gap: 12 }}>
        {!isConfirmed ? (
          <>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => onBackToMarking(0)}
            >
              <ArrowLeft size={17} /> Make corrections
            </button>
            <button
              type="button"
              className="btn btn-lg btn-primary"
              disabled={confirming}
              onClick={() => void handleConfirm()}
            >
              <CheckCircle2 size={20} />
              {confirming ? 'Saving…' : 'Confirm attendance'}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setPdfModalOpen(true)}
            >
              <Download size={18} />
              Export attendance
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onDoneAfterConfirm(session.id)}
            >
              Done — back to overview
            </button>
          </>
        )}
      </div>

      {/* Explicit post-confirmation export choice */}
      <ConfirmDialog
        open={askPdfOpen}
        title="Would you like to export this attendance?"
        description="Your attendance record is already saved offline on this device. Choose No export to return to the overview, or pick PDF, Word (.docx), Excel (.xlsx), CSV, or Plain text."
        onClose={() => {
          setAskPdfOpen(false);
          onDoneAfterConfirm(session.id);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setAskPdfOpen(false);
                onDoneAfterConfirm(session.id);
              }}
            >
              No export
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setAskPdfOpen(false);
                setPdfModalOpen(true);
              }}
            >
              <Download size={17} /> Choose export format
            </button>
          </>
        }
      />

      {/* Incomplete guard */}
      <ConfirmDialog
        open={unmarkedPromptOpen}
        title="Finish unmarked students first"
        description={`There are still ${stats.unmarked} unmarked student${stats.unmarked === 1 ? '' : 's'}. Please mark them Present or Absent above, or choose "Mark remaining absent".`}
        onClose={() => setUnmarkedPromptOpen(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setUnmarkedPromptOpen(false)}
            >
              Go back
            </button>
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={() => {
                const updated = markRemainingAs(session, 'absent');
                onUpdateSession(updated);
                setUnmarkedPromptOpen(false);
              }}
            >
              Mark remaining absent
            </button>
          </>
        }
      />

      {/* Multi-format Export Attendance modal (lazy-loaded) */}
      {pdfModalOpen && (
        <Suspense
          fallback={
            <div className="modal-backdrop" role="status">
              <div className="card" style={{ padding: '20px 26px' }}>Loading export options…</div>
            </div>
          }
        >
          <ExportAttendanceModal
            open={pdfModalOpen}
            session={session}
            onClose={() => {
              setPdfModalOpen(false);
              onDoneAfterConfirm(session.id);
            }}
            onExported={(filename, _fmt, meta) => {
              onUpdateSession({
                ...session,
                subject: meta.subject,
                dateStr: meta.dateStr,
                timeStr: meta.timeStr,
                notes: meta.notes,
                updatedAt: new Date().toISOString(),
              });
              setPdfModalOpen(false);
              onNotify(`Attendance saved and exported ${filename}`);
              onDoneAfterConfirm(session.id);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
