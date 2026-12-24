import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  Play,
  Plus,
  Trash2,
  Upload,
  UserMinus,
  Users,
} from 'lucide-react';
import type { AttendanceSession, ClassGroup, Student } from '../types';
import { DeleteClassDialog } from '../components/DeleteClassDialog';

interface HomeScreenProps {
  classes: ClassGroup[];
  students: Student[];
  sessions: AttendanceSession[];
  activeDraftSession: AttendanceSession | null;
  onRequestTakeAttendance: () => void;
  onContinueActiveSession: (sessionId: string) => void;
  onRequestDiscardActiveSession: () => void;
  onOpenClass: (classId: string, startInRemoveMode?: boolean) => void;
  onOpenImportIntoClass: (cls: ClassGroup) => void;
  onDeleteClass: (classId: string) => Promise<void>;
  onExportBackup: () => Promise<void>;
  onOpenImport: () => void;
  onGoToClasses: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  classes,
  students,
  sessions,
  activeDraftSession,
  onRequestTakeAttendance,
  onContinueActiveSession,
  onRequestDiscardActiveSession,
  onOpenClass,
  onOpenImportIntoClass,
  onDeleteClass,
  onExportBackup,
  onOpenImport,
  onGoToClasses,
}) => {
  const [pendingDelete, setPendingDelete] = useState<ClassGroup | null>(null);
  const activeClasses = useMemo(() => classes.filter((c) => !c.archived), [classes]);

  const classEntries = useMemo(
    () =>
      activeClasses.map((cls) => {
        const hasStudents = students.some((s) => s.classId === cls.id);
        // Strictly count confirmed sessions whose classId matches this exact class.
        const confirmedSessionCount = sessions.filter(
          (s) => s.classId === cls.id && s.status === 'confirmed',
        ).length;
        return {
          cls,
          hasStudents,
          confirmedSessionCount,
        };
      }),
    [activeClasses, students, sessions],
  );

  return (
    <div className="stack-md">
      {/* Single active-session blocking banner (ONLY Continue or Discard) */}
      {activeDraftSession && (
        <section
          className="banner warn"
          role="alert"
          style={{ flexWrap: 'wrap', alignItems: 'center', marginBottom: 0 }}
        >
          <AlertTriangle size={20} style={{ flexShrink: 0 }} />
          <div className="banner-body" style={{ minWidth: 220 }}>
            <strong>
              Finish or discard the current attendance for {activeDraftSession.classNameSnapshot}{' '}
              before starting another class.
            </strong>
          </div>
          <div className="flex-row flex-wrap">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onContinueActiveSession(activeDraftSession.id)}
            >
              <Play size={15} /> Continue current attendance
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger-outline"
              onClick={onRequestDiscardActiveSession}
            >
              <Trash2 size={15} /> Discard this attendance
            </button>
          </div>
        </section>
      )}

      {/* Simple original hero banner */}
      <section className="hero-card" aria-label="Attendance overview">
        <div style={{ minWidth: 0 }}>
          <span className="chip primary" style={{ marginBottom: 10 }}>
            <CalendarCheck size={14} />{' '}
            {activeClasses.length === 0
              ? 'No classes set up yet'
              : `${activeClasses.length} class${activeClasses.length === 1 ? '' : 'es'} set up`}
          </span>
          <h2
            style={{
              margin: 0,
              fontSize: '1.6rem',
              fontWeight: 850,
              letterSpacing: '-0.025em',
            }}
          >
            Choose a class to take attendance
          </h2>
        </div>

        <div className="flex-row flex-wrap">
          {activeClasses.length > 0 ? (
            <button
              type="button"
              className="btn btn-lg btn-primary"
              onClick={onRequestTakeAttendance}
            >
              <Play size={18} />
              Take attendance
            </button>
          ) : (
            <button type="button" className="btn btn-lg btn-primary" onClick={onOpenImport}>
              <Upload size={18} />
              Import first class
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onOpenImport}>
            <Plus size={18} />
            New class
          </button>
        </div>
      </section>

      {/* Plain Class overview: ONLY class name + confirmed attendance session count */}
      <section>
        <div className="flex-between flex-wrap" style={{ marginBottom: 12, gap: 10 }}>
          <h3 className="section-title" style={{ margin: 0 }}>
            <Users size={18} />
            Class overview
          </h3>
          {activeClasses.length > 0 && (
            <button type="button" className="btn btn-sm btn-outline" onClick={onGoToClasses}>
              Manage classes
            </button>
          )}
        </div>

        {classEntries.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Users size={28} />
            </div>
            <h3 style={{ margin: 0, fontSize: '1.25rem' }}>No classes yet</h3>
            <p className="text-muted" style={{ margin: 0, maxWidth: 430 }}>
              Create a class and import students from CSV, Excel (.xlsx/.xls), Word (.docx), plain text, or manual paste.
            </p>
            <div className="flex-row flex-wrap" style={{ justifyContent: 'center', marginTop: 6 }}>
              <button type="button" className="btn btn-primary" onClick={onOpenImport}>
                <Upload size={18} />
                Create class & import roster
              </button>
            </div>
          </div>
        ) : (
          <div className="card-grid">
            {classEntries.map(({ cls, hasStudents, confirmedSessionCount }) => (
              <article
                key={cls.id}
                className="class-card class-card-clickable"
                onClick={() => onOpenClass(cls.id, false)}
              >
                <div className="class-card-top">
                  <div className="class-card-main">
                    <h4 className="class-card-title">
                      <button
                        type="button"
                        className="class-card-title-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenClass(cls.id, false);
                        }}
                      >
                        {cls.name}
                      </button>
                    </h4>
                    <p className="class-card-meta" style={{ fontSize: '0.94rem', marginTop: 6 }}>
                      {confirmedSessionCount === 0
                        ? '0 attendance sessions'
                        : `${confirmedSessionCount} attendance session${confirmedSessionCount === 1 ? '' : 's'}`}
                    </p>
                    {confirmedSessionCount === 0 && (
                      <p className="class-card-meta" style={{ marginTop: 2 }}>
                        No attendance taken yet
                      </p>
                    )}
                  </div>
                  {!hasStudents && <span className="chip warn">Needs students</span>}
                </div>

                <div
                  className="class-card-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenClass(cls.id, false);
                    }}
                  >
                    Open class
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenImportIntoClass(cls);
                    }}
                  >
                    <Upload size={14} /> Add students
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    disabled={!hasStudents}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenClass(cls.id, true);
                    }}
                  >
                    <UserMinus size={14} /> Remove students
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger-outline"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDelete(cls);
                    }}
                  >
                    <Trash2 size={14} /> Delete class
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <DeleteClassDialog
        open={Boolean(pendingDelete)}
        cls={pendingDelete}
        studentCount={
          pendingDelete ? students.filter((s) => s.classId === pendingDelete.id).length : 0
        }
        confirmedSessionCount={
          pendingDelete
            ? sessions.filter((s) => s.classId === pendingDelete.id && s.status === 'confirmed').length
            : 0
        }
        hasActiveDraft={
          pendingDelete
            ? sessions.some((s) => s.classId === pendingDelete.id && s.status === 'in_progress')
            : false
        }
        onClose={() => setPendingDelete(null)}
        onExportBackup={onExportBackup}
        onConfirmDelete={onDeleteClass}
      />
    </div>
  );
};
