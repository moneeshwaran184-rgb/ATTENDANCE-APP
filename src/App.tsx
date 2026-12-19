import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, AlertCircle } from 'lucide-react';
import type { AttendanceSession, ClassGroup, NavTab } from './types';
import { useAppState } from './hooks/useAppState';
import { createAttendanceSession } from './lib/attendance';
import { applyPendingUpdate, subscribeSwUpdate } from './lib/swUpdate';
import { AppShell } from './components/AppShell';
import { ToastHost } from './components/Toast';
import { UpdateBanner } from './components/UpdateBanner';
import { ClassChooserModal } from './components/ClassChooserModal';
import { StartAttendanceModal } from './components/StartAttendanceModal';
import { ActiveSessionBlockModal } from './components/ActiveSessionBlockModal';

// Lazy-load heavy wizard modal so cold startup stays fast on budget Android phones
const ImportWizardModal = lazy(() =>
  import('./components/ImportWizardModal').then((m) => ({ default: m.ImportWizardModal })),
);
import { HomeScreen } from './screens/HomeScreen';
import { ClassesScreen } from './screens/ClassesScreen';
import { ClassDetailScreen } from './screens/ClassDetailScreen';
import { TakeAttendanceScreen } from './screens/TakeAttendanceScreen';
import { SessionReviewScreen } from './screens/SessionReviewScreen';
import { HistoryScreen } from './screens/HistoryScreen';
import { SessionDetailScreen } from './screens/SessionDetailScreen';
import { SettingsScreen } from './screens/SettingsScreen';

type RouteState =
  | { view: 'tab'; tab: NavTab }
  | { view: 'classDetail'; classId: string; removeMode?: boolean }
  | { view: 'take'; sessionId: string }
  | { view: 'review'; sessionId: string }
  | { view: 'sessionDetail'; sessionId: string };

export const App: React.FC = () => {
  const state = useAppState();
  // Never auto-resume an unfinished session on app launch.
  const [route, setRoute] = useState<RouteState>({ view: 'tab', tab: 'home' });

  const [importOpen, setImportOpen] = useState(false);
  const [importTargetClass, setImportTargetClass] = useState<ClassGroup | null>(null);

  const [chooserOpen, setChooserOpen] = useState(false);
  const [startTargetClassId, setStartTargetClassId] = useState<string | null>(null);
  const [startFromChooser, setStartFromChooser] = useState(false);
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [swUpdateReady, setSwUpdateReady] = useState(false);
  const [swBannerDismissed, setSwBannerDismissed] = useState(false);

  useEffect(() => {
    return subscribeSwUpdate((ready) => {
      setSwUpdateReady(ready);
      if (ready) setSwBannerDismissed(false);
    });
  }, []);

  const activeTab: NavTab = useMemo(() => {
    if (route.view === 'tab') return route.tab;
    if (route.view === 'classDetail') return 'classes';
    if (route.view === 'sessionDetail') return 'history';
    return 'home';
  }, [route]);

  const resolvedTheme: 'light' | 'dark' = useMemo(() => {
    if (state.settings.theme === 'dark') return 'dark';
    if (state.settings.theme === 'light') return 'light';
    return typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }, [state.settings.theme]);

  const toggleTheme = () => {
    void state.updateSettings({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' });
  };

  const openImportForNewClass = () => {
    setImportTargetClass(null);
    setImportOpen(true);
  };

  const openImportIntoClass = (cls: ClassGroup) => {
    setImportTargetClass(cls);
    setImportOpen(true);
  };

  // Triggered by the left sidebar "+" button or dashboard "Take attendance" button.
  // Never starts attendance directly and never auto-picks the first class.
  const handleRequestClassChooser = () => {
    if (state.activeDraftSession) {
      setBlockModalOpen(true);
      return;
    }
    setChooserOpen(true);
  };

  // Triggered by a specific class card's "Take attendance" button or after choosing a class.
  // Shows the explicit Start attendance confirmation screen before marking starts.
  const handleRequestStartClass = (classId: string, fromChooser = false) => {
    if (state.activeDraftSession) {
      setChooserOpen(false);
      setStartTargetClassId(null);
      setBlockModalOpen(true);
      return;
    }
    const clsStudents = state.students.filter((s) => s.classId === classId);
    if (clsStudents.length === 0) {
      state.pushToast('This class needs a student roster before taking attendance.', {
        tone: 'warning',
      });
      setChooserOpen(false);
      setRoute({ view: 'classDetail', classId });
      return;
    }
    setChooserOpen(false);
    setStartFromChooser(fromChooser);
    setStartTargetClassId(classId);
  };

  const handleConfirmStartAttendance = async (meta: {
    subject: string;
    notes: string;
    dateStr: string;
    timeStr: string;
  }) => {
    if (!startTargetClassId) return;
    const cls = state.classes.find((c) => c.id === startTargetClassId);
    if (!cls) return;
    const clsStudents = state.students.filter((s) => s.classId === cls.id);
    if (clsStudents.length === 0) {
      setStartTargetClassId(null);
      setRoute({ view: 'classDetail', classId: cls.id });
      return;
    }

    const session = createAttendanceSession(cls, clsStudents, meta);
    const result = await state.startAttendanceLocked(session);
    setStartTargetClassId(null);

    if (!result.ok) {
      setBlockModalOpen(true);
      return;
    }

    setRoute({ view: 'take', sessionId: result.session.id });
  };

  const handleContinueActiveSession = (sessionId: string) => {
    setBlockModalOpen(false);
    setRoute({ view: 'take', sessionId });
  };

  const handleDiscardActiveSession = async (sessionId: string) => {
    const discardedName =
      state.sessions.find((s) => s.id === sessionId)?.classNameSnapshot ?? 'this class';
    await state.discardActiveSession(sessionId);
    setBlockModalOpen(false);
    state.pushToast(
      `Discarded unfinished attendance for "${discardedName}". Confirmed history is untouched.`,
      { tone: 'info' },
    );
    setRoute({ view: 'tab', tab: 'home' });
  };

  const handleSaveImportedRoster = async (params: {
    targetClassId: string | null;
    className: string;
    description: string;
    students: Array<{ name: string; rollNumber: string; studentId: string }>;
  }) => {
    let targetId = params.targetClassId;
    if (!targetId) {
      const created = await state.createClass(params.className, params.description);
      targetId = created.id;
    }
    await state.addStudentsBulk(targetId, params.students);
    state.pushToast(
      `Saved ${params.students.length} student${params.students.length === 1 ? '' : 's'} to "${params.className}".`,
      { tone: 'success' },
    );
    setRoute({ view: 'classDetail', classId: targetId });
  };

  const currentClass =
    route.view === 'classDetail' ? state.classes.find((c) => c.id === route.classId) ?? null : null;

  const currentSession: AttendanceSession | null =
    route.view === 'take' || route.view === 'review' || route.view === 'sessionDetail'
      ? state.sessions.find((s) => s.id === route.sessionId) ?? null
      : null;

  const startTargetClass = startTargetClassId
    ? state.classes.find((c) => c.id === startTargetClassId) ?? null
    : null;
  const startTargetStudentCount = startTargetClass
    ? state.students.filter((s) => s.classId === startTargetClass.id).length
    : 0;

  const isFocusedFlow = route.view === 'take' || route.view === 'review';

  const topbarTitle =
    route.view === 'take' && currentSession
      ? currentSession.classNameSnapshot
      : route.view === 'review' && currentSession
        ? 'Confirm attendance'
        : 'RollCall';

  const topbarSubtitle =
    route.view === 'take'
      ? 'Active attendance session (saved locally)'
      : route.view === 'review' && currentSession
        ? currentSession.classNameSnapshot
        : undefined;

  const topbarLeft =
    route.view === 'take' && currentSession ? (
      <button
        type="button"
        className="icon-btn"
        aria-label="Back to overview"
        title="Finish or discard active attendance"
        onClick={() => setRoute({ view: 'tab', tab: 'home' })}
      >
        <ArrowLeft size={20} />
      </button>
    ) : undefined;

  return (
    <>
      <AppShell
        activeTab={activeTab}
        onSelectTab={(tab) => setRoute({ view: 'tab', tab })}
        onQuickTakeAttendance={handleRequestClassChooser}
        isOnline={state.isOnline}
        resolvedTheme={resolvedTheme}
        onToggleTheme={toggleTheme}
        hideNavigation={isFocusedFlow}
        topbarTitle={topbarTitle}
        topbarSubtitle={topbarSubtitle}
        topbarLeft={topbarLeft}
      >
        {state.loading ? (
          <div className="empty-state" style={{ marginTop: 24 }}>
            <p className="text-muted" style={{ margin: 0 }}>
              Loading local attendance records…
            </p>
          </div>
        ) : state.loadError ? (
          <div className="banner error" role="alert">
            <AlertCircle size={20} />
            <div className="banner-body">
              <strong>Storage error:</strong> {state.loadError}
            </div>
          </div>
        ) : route.view === 'tab' && route.tab === 'home' ? (
          <HomeScreen
            classes={state.classes}
            students={state.students}
            sessions={state.sessions}
            activeDraftSession={state.activeDraftSession}
            onRequestTakeAttendance={handleRequestClassChooser}
            onRequestStartClass={(id) => handleRequestStartClass(id, false)}
            onContinueActiveSession={handleContinueActiveSession}
            onRequestDiscardActiveSession={() => setBlockModalOpen(true)}
            onOpenClass={(classId, removeMode) =>
              setRoute({ view: 'classDetail', classId, removeMode })
            }
            onOpenImportIntoClass={openImportIntoClass}
            onDeleteClass={state.removeClass}
            onExportBackup={state.exportBackupNow}
            onOpenImport={openImportForNewClass}
            onGoToClasses={() => setRoute({ view: 'tab', tab: 'classes' })}
          />
        ) : route.view === 'tab' && route.tab === 'classes' ? (
          <ClassesScreen
            classes={state.classes}
            students={state.students}
            sessions={state.sessions}
            onOpenClass={(classId, removeMode) =>
              setRoute({ view: 'classDetail', classId, removeMode })
            }
            onTakeAttendance={(id) => handleRequestStartClass(id, false)}
            onOpenImport={openImportForNewClass}
            onOpenImportIntoClass={openImportIntoClass}
            onCreateManualClass={async (name, desc) => {
              const cls = await state.createClass(name, desc);
              state.pushToast(`Created class "${cls.name}".`, { tone: 'success' });
              setRoute({ view: 'classDetail', classId: cls.id });
            }}
            onRenameClass={async (cls, name, description) => {
              await state.updateClass({ ...cls, name: name.trim(), description: description.trim() });
              state.pushToast('Class updated.', { tone: 'success' });
            }}
            onArchiveClass={state.archiveClass}
            onDeleteClass={state.removeClass}
            onExportBackup={state.exportBackupNow}
          />
        ) : route.view === 'classDetail' && currentClass ? (
          <ClassDetailScreen
            key={`${currentClass.id}-${route.removeMode ? 'rm' : 'std'}`}
            cls={currentClass}
            students={state.students.filter((s) => s.classId === currentClass.id)}
            sessions={state.sessions}
            initialRemoveMode={Boolean(route.removeMode)}
            onBack={() => setRoute({ view: 'tab', tab: 'classes' })}
            onTakeAttendance={(id) => handleRequestStartClass(id, false)}
            onOpenImportIntoClass={openImportIntoClass}
            onChangeSortMode={(id, mode) => void state.setClassSortMode(id, mode)}
            onSaveStudent={state.saveStudent}
            onRemoveStudent={state.removeStudentWithUndo}
            onRemoveStudentsBulk={state.removeStudentsBulk}
            onReorderStudents={state.reorderStudents}
            onArchiveClass={state.archiveClass}
            onRenameClass={async (cls, name, description) => {
              await state.updateClass({ ...cls, name: name.trim(), description: description.trim() });
              state.pushToast('Class updated.', { tone: 'success' });
            }}
            onDeleteClass={state.removeClass}
            onExportBackup={state.exportBackupNow}
            onNotify={(msg) => state.pushToast(msg, { tone: 'success' })}
          />
        ) : route.view === 'take' && currentSession ? (
          <TakeAttendanceScreen
            session={currentSession}
            onUpdateSession={(next) => void state.updateActiveDraft(next)}
            onDiscardSession={() => setBlockModalOpen(true)}
            onProceedToReview={(ready) => {
              void state.updateActiveDraft(ready);
              setRoute({ view: 'review', sessionId: ready.id });
            }}
          />
        ) : route.view === 'review' && currentSession ? (
          <SessionReviewScreen
            session={currentSession}
            onUpdateSession={(next) => {
              if (next.status === 'confirmed') {
                void state.upsertSession(next);
              } else {
                void state.updateActiveDraft(next);
              }
            }}
            onBackToMarking={(idx) => {
              if (typeof idx === 'number') {
                void state.updateActiveDraft({ ...currentSession, currentIndex: idx });
              }
              setRoute({ view: 'take', sessionId: currentSession.id });
            }}
            onConfirmSession={async (confirmed) => {
              await state.confirmSession(confirmed);
              state.pushToast(
                `Attendance saved for "${confirmed.classNameSnapshot}".`,
                { tone: 'success' },
              );
            }}
            onDoneAfterConfirm={() => {
              setRoute({ view: 'tab', tab: 'home' });
            }}
            onNotify={(msg) => state.pushToast(msg, { tone: 'success' })}
          />
        ) : route.view === 'tab' && route.tab === 'history' ? (
          <HistoryScreen
            classes={state.classes}
            sessions={state.sessions}
            onOpenSession={(sessionId) => setRoute({ view: 'sessionDetail', sessionId })}
            onDeleteSession={state.removeSession}
            onExportBackup={state.exportBackupNow}
          />
        ) : route.view === 'sessionDetail' && currentSession ? (
          <SessionDetailScreen
            session={currentSession}
            onBack={() => setRoute({ view: 'tab', tab: 'history' })}
            onUpdateSession={state.upsertSession}
            onDeleteSession={state.removeSession}
            onExportBackup={state.exportBackupNow}
            onNotify={(msg) => state.pushToast(msg, { tone: 'success' })}
          />
        ) : route.view === 'tab' && route.tab === 'settings' ? (
          <SettingsScreen
            settings={state.settings}
            storageRefreshKey={state.classes.length + state.students.length + state.sessions.length}
            onUpdateSettings={state.updateSettings}
            onRestoreBackup={state.importBackup}
            onClearAll={state.wipeEverything}
            onNotify={(msg, tone) => state.pushToast(msg, { tone })}
          />
        ) : (
          <HomeScreen
            classes={state.classes}
            students={state.students}
            sessions={state.sessions}
            activeDraftSession={state.activeDraftSession}
            onRequestTakeAttendance={handleRequestClassChooser}
            onRequestStartClass={(id) => handleRequestStartClass(id, false)}
            onContinueActiveSession={handleContinueActiveSession}
            onRequestDiscardActiveSession={() => setBlockModalOpen(true)}
            onOpenClass={(classId, removeMode) =>
              setRoute({ view: 'classDetail', classId, removeMode })
            }
            onOpenImportIntoClass={openImportIntoClass}
            onDeleteClass={state.removeClass}
            onExportBackup={state.exportBackupNow}
            onOpenImport={openImportForNewClass}
            onGoToClasses={() => setRoute({ view: 'tab', tab: 'classes' })}
          />
        )}
      </AppShell>

      <ClassChooserModal
        open={chooserOpen}
        classes={state.classes}
        students={state.students}
        onClose={() => setChooserOpen(false)}
        onSelectClass={(id) => handleRequestStartClass(id, true)}
        onOpenRoster={(classId) => setRoute({ view: 'classDetail', classId })}
        onCreateImportClass={openImportForNewClass}
      />

      <StartAttendanceModal
        open={Boolean(startTargetClass)}
        cls={startTargetClass}
        studentCount={startTargetStudentCount}
        showBackToChooser={startFromChooser}
        onBack={() => {
          setStartTargetClassId(null);
          setChooserOpen(true);
        }}
        onClose={() => setStartTargetClassId(null)}
        onStart={(meta) => void handleConfirmStartAttendance(meta)}
      />

      <ActiveSessionBlockModal
        open={blockModalOpen}
        activeSession={state.activeDraftSession}
        onClose={() => setBlockModalOpen(false)}
        onContinue={handleContinueActiveSession}
        onDiscard={handleDiscardActiveSession}
      />

      {importOpen && (
        <Suspense
          fallback={
            <div className="modal-backdrop" role="status" aria-live="polite">
              <div className="card" style={{ padding: '20px 26px' }}>
                Loading roster importer…
              </div>
            </div>
          }
        >
          <ImportWizardModal
            open={importOpen}
            existingClass={importTargetClass}
            existingStudents={
              importTargetClass
                ? state.students.filter((s) => s.classId === importTargetClass.id)
                : []
            }
            onClose={() => setImportOpen(false)}
            onSaveRoster={handleSaveImportedRoster}
          />
        </Suspense>
      )}

      <UpdateBanner
        visible={swUpdateReady && !swBannerDismissed}
        hasActiveSession={Boolean(state.activeDraftSession)}
        onRefresh={() => void applyPendingUpdate()}
        onDismiss={() => setSwBannerDismissed(true)}
      />

      <ToastHost toasts={state.toasts} onDismiss={state.dismissToast} />
    </>
  );
};
export default App;

