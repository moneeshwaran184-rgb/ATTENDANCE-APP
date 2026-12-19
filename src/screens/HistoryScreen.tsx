import React, { useMemo, useState } from 'react';
import { Calendar, Download, History, Search, Trash2 } from 'lucide-react';
import type { AttendanceSession, ClassGroup } from '../types';
import { formatReadableDate, formatReadableTime } from '../lib/id';
import { getSessionStats } from '../lib/attendance';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface HistoryScreenProps {
  classes: ClassGroup[];
  sessions: AttendanceSession[];
  onOpenSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onExportBackup: () => Promise<void>;
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({
  classes,
  sessions,
  onOpenSession,
  onDeleteSession,
  onExportBackup,
}) => {
  const [classFilter, setClassFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<AttendanceSession | null>(null);
  const [deleting, setDeleting] = useState(false);

  // History shows confirmed sessions only — no unfinished drafts or Resume buttons.
  const confirmedSessions = useMemo(
    () => sessions.filter((s) => s.status === 'confirmed'),
    [sessions],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return confirmedSessions.filter((s) => {
      if (classFilter !== 'all' && s.classId !== classFilter) return false;
      if (dateFilter && s.dateStr !== dateFilter) return false;
      if (q) {
        const hay = `${s.classNameSnapshot} ${s.subject} ${s.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [confirmedSessions, classFilter, dateFilter, query]);

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await onDeleteSession(pendingDelete.id);
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h2 className="page-title">Attendance history</h2>
          <p className="page-subtitle">
            Review confirmed session snapshots, export absentee PDFs, or remove an individual session record.
          </p>
        </div>
      </div>

      <div className="toolbar">
        <div className="search-box">
          <Search size={18} />
          <input
            type="search"
            className="input"
            placeholder="Search by class, subject, or notes…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <select
          className="select"
          style={{ width: 'auto', minWidth: 180 }}
          aria-label="Filter by class"
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
        >
          <option value="all">All classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <input
          type="date"
          className="input"
          style={{ width: 'auto' }}
          aria-label="Filter by date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
        />

        {(classFilter !== 'all' || dateFilter || query) && (
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => {
              setClassFilter('all');
              setDateFilter('');
              setQuery('');
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <History size={28} />
          </div>
          <h3 style={{ margin: 0 }}>
            {confirmedSessions.length === 0
              ? 'No confirmed attendance sessions yet'
              : 'No matching sessions'}
          </h3>
          <p className="text-muted" style={{ margin: 0, maxWidth: 420 }}>
            {confirmedSessions.length === 0
              ? 'Completed and confirmed attendance sessions will appear here with frozen roster snapshots.'
              : 'Try clearing your class or date filters.'}
          </p>
        </div>
      ) : (
        <div className="list-stack">
          {filtered.map((sess) => {
            const st = getSessionStats(sess);
            return (
              <div key={sess.id} className="list-row" style={{ flexWrap: 'wrap' }}>
                <div className="list-row-main">
                  <p className="list-row-title" style={{ marginBottom: 4 }}>
                    {sess.classNameSnapshot}
                  </p>
                  <p className="list-row-sub">
                    {sess.subject ? `${sess.subject} • ` : ''}
                    <Calendar size={12} style={{ verticalAlign: -1, marginRight: 3 }} />
                    {formatReadableDate(sess.dateStr)} at {formatReadableTime(sess.timeStr)}
                    {sess.notes ? ` • ${sess.notes}` : ''}
                  </p>
                </div>

                <div className="flex-row flex-wrap">
                  <span className="chip present">{st.present} Present</span>
                  <span className="chip absent">{st.absent} Absent</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => onOpenSession(sess.id)}
                  >
                    View details
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger-outline"
                    aria-label={`Delete session for ${sess.classNameSnapshot} on ${formatReadableDate(sess.dateStr)}`}
                    onClick={() => setPendingDelete(sess)}
                  >
                    <Trash2 size={14} /> Delete session
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete this attendance session?"
        onClose={() => {
          if (!deleting) setPendingDelete(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => void onExportBackup()}
              disabled={deleting}
              style={{ marginRight: 'auto' }}
            >
              <Download size={14} /> Export backup first
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setPendingDelete(null)}
              disabled={deleting}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void handleConfirmDelete()}
              disabled={deleting}
            >
              <Trash2 size={15} />
              {deleting ? 'Deleting…' : 'Delete session'}
            </button>
          </>
        }
      >
        {pendingDelete && (
          <p style={{ margin: 0, lineHeight: 1.55 }}>
            Delete the confirmed attendance record for{' '}
            <strong>{pendingDelete.classNameSnapshot}</strong> on{' '}
            <strong>{formatReadableDate(pendingDelete.dateStr)}</strong> at{' '}
            <strong>{formatReadableTime(pendingDelete.timeStr)}</strong>? Only this session record will be removed — the class, its student roster, and all other sessions will remain intact.
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
};
