import React, { useMemo, useState } from 'react';
import { BookOpen, Calendar, Download, History, Search, Trash2 } from 'lucide-react';
import type { AttendanceSession, ClassGroup } from '../types';
import { formatReadableDate, formatReadableTime } from '../lib/id';
import {
  UNASSIGNED_SUBJECT_ID,
  countUnassignedConfirmedSessions,
  getClassSubjects,
  getSessionStats,
  normalizeSubjectKey,
  sessionMatchesSubject,
} from '../lib/attendance';
import { ConfirmDialog } from '../components/ConfirmDialog';

interface HistoryScreenProps {
  classes: ClassGroup[];
  sessions: AttendanceSession[];
  classFilter: string;
  subjectFilter: string;
  onChangeClassFilter: (classId: string) => void;
  onChangeSubjectFilter: (subjectId: string) => void;
  onOpenSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onExportBackup: () => Promise<void>;
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({
  classes,
  sessions,
  classFilter,
  subjectFilter,
  onChangeClassFilter,
  onChangeSubjectFilter,
  onOpenSession,
  onDeleteSession,
  onExportBackup,
}) => {
  const [dateFilter, setDateFilter] = useState('');
  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<AttendanceSession | null>(null);
  const [deleting, setDeleting] = useState(false);

  // History shows confirmed sessions only — no unfinished drafts or Resume buttons.
  const confirmedSessions = useMemo(
    () => sessions.filter((s) => s.status === 'confirmed'),
    [sessions],
  );

  const selectedClass = useMemo(
    () => (classFilter !== 'all' ? classes.find((c) => c.id === classFilter) ?? null : null),
    [classes, classFilter],
  );

  const classSubjects = useMemo(
    () => (selectedClass ? getClassSubjects(selectedClass, sessions) : []),
    [selectedClass, sessions],
  );

  const allSubjectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of classes) {
      for (const sub of c.subjects ?? []) {
        const key = normalizeSubjectKey(sub.name);
        if (key && !map.has(key)) map.set(key, sub.name.trim());
      }
    }
    for (const s of confirmedSessions) {
      const key = normalizeSubjectKey(s.subject);
      if (key && !map.has(key)) map.set(key, s.subject.trim());
    }
    return Array.from(map.entries()).map(([key, name]) => ({
      value: `name:${key}`,
      label: name,
    }));
  }, [classes, confirmedSessions]);

  const hasUnassignedSessions = useMemo(() => {
    if (selectedClass) {
      return countUnassignedConfirmedSessions(sessions, selectedClass.id) > 0;
    }
    return confirmedSessions.some((s) => !s.subjectId && !s.subject.trim());
  }, [selectedClass, sessions, confirmedSessions]);

  const activeSubjectLabel = useMemo(() => {
    if (subjectFilter === 'all') return null;
    if (subjectFilter === UNASSIGNED_SUBJECT_ID) return 'Unassigned (General)';
    if (selectedClass) {
      return classSubjects.find((sub) => sub.id === subjectFilter)?.name ?? null;
    }
    if (subjectFilter.startsWith('name:')) {
      const key = subjectFilter.slice(5);
      return allSubjectOptions.find((opt) => opt.value === `name:${key}`)?.label ?? key;
    }
    return null;
  }, [subjectFilter, selectedClass, classSubjects, allSubjectOptions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return confirmedSessions.filter((s) => {
      if (classFilter !== 'all' && s.classId !== classFilter) return false;
      if (subjectFilter !== 'all') {
        if (selectedClass) {
          if (!sessionMatchesSubject(s, subjectFilter, classSubjects)) return false;
        } else if (subjectFilter === UNASSIGNED_SUBJECT_ID) {
          if (s.subjectId || s.subject.trim()) return false;
        } else if (subjectFilter.startsWith('name:')) {
          const targetKey = subjectFilter.slice(5);
          if (normalizeSubjectKey(s.subject) !== targetKey) return false;
        }
      }
      if (dateFilter && s.dateStr !== dateFilter) return false;
      if (q) {
        const hay = `${s.classNameSnapshot} ${s.subject} ${s.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [confirmedSessions, classFilter, subjectFilter, selectedClass, classSubjects, dateFilter, query]);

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
          onChange={(e) => {
            onChangeClassFilter(e.target.value);
            onChangeSubjectFilter('all');
          }}
        >
          <option value="all">All classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          className="select"
          style={{ width: 'auto', minWidth: 175 }}
          aria-label="Filter by subject"
          value={subjectFilter}
          onChange={(e) => onChangeSubjectFilter(e.target.value)}
        >
          <option value="all">All subjects</option>
          {selectedClass
            ? classSubjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                </option>
              ))
            : allSubjectOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
          {hasUnassignedSessions && (
            <option value={UNASSIGNED_SUBJECT_ID}>Unassigned (General)</option>
          )}
        </select>

        <input
          type="date"
          className="input"
          style={{ width: 'auto' }}
          aria-label="Filter by date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
        />

        {(classFilter !== 'all' || subjectFilter !== 'all' || dateFilter || query) && (
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => {
              onChangeClassFilter('all');
              onChangeSubjectFilter('all');
              setDateFilter('');
              setQuery('');
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      {activeSubjectLabel && (
        <div className="banner info" style={{ marginBottom: 0 }}>
          <BookOpen size={18} />
          <div className="banner-body">
            Showing <strong>{activeSubjectLabel}</strong> history only
            {selectedClass ? ` for ${selectedClass.name}` : ''}. Sessions for other subjects are hidden here.
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <History size={28} />
          </div>
          <h3 style={{ margin: 0 }}>
            {confirmedSessions.length === 0
              ? 'No confirmed attendance sessions yet'
              : activeSubjectLabel
                ? `No confirmed sessions for ${activeSubjectLabel}`
                : 'No matching sessions'}
          </h3>
          <p className="text-muted" style={{ margin: 0, maxWidth: 420 }}>
            {confirmedSessions.length === 0
              ? 'Completed and confirmed attendance sessions will appear here with frozen roster snapshots.'
              : activeSubjectLabel
                ? 'Take attendance under this subject to see its history here, or clear filters to view other subjects.'
                : 'Try clearing your class, subject, or date filters.'}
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
