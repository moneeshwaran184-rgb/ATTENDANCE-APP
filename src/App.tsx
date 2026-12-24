import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, AlertCircle } from 'lucide-react';
import type { AttendanceSession, ClassGroup, NavTab } from './types';
import { useAppState } from './hooks/useAppState';
import {
  createAttendanceSession,
  getClassSubjects,
  getMostRecentSubjectId,
} from './lib/attendance';
import { Capacitor } from '@capacitor/core';
import { applyPendingUpdate, subscribeSwUpdate } from './lib/swUpdate';
import { useBackHandler } from './lib/backNavigation';
import {
  checkForAppUpdate,
  getInstalledAppVersion,
  openUpdateDownloadInBrowser,
  type InstalledAppVersion,
  type UpdateCheckResult,
  type UpdateManifest,
} from './lib/appUpdate';
import { AppUpdateModal } from './components/AppUpdateModal';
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

function isSameRoute(a: RouteState, b: RouteState): boolean {
  if (a.view !== b.view) return false;
  if (a.view === 'tab' && b.view === 'tab') return a.tab === b.tab;
  if (a.view === 'classDetail' && b.view === 'classDetail') {
    return a.classId === b.classId && Boolean(a.removeMode) === Boolean(b.removeMode);
  }
  if (
    (a.view === 'take' && b.view === 'take') ||
    (a.view === 'review' && b.view === 'review') ||
    (a.view === 'sessionDetail' && b.view === 'sessionDetail')
  ) {
    return a.sessionId === b.sessionId;
  }
  return false;
}

export const App: React.FC = () => {
  const state = useAppState();
  // Never auto-resume an unfinished session on app launch.
  const [route, setRoute] = useState<RouteState>({ view: 'tab', tab: 'home' });
  const routeStackRef = useRef<RouteState[]>([]);
  const routeRef = useRef<RouteState>(route);
  routeRef.current = route;

  const navigateTo = useCallback((next: RouteState, options?: { replace?: boolean; clearStack?: boolean }) => {
    const prev = routeRef.current;
    if (options?.clearStack) {
      routeStackRef.current = [];
    } else if (!options?.replace && !isSameRoute(prev, next)) {
      routeStackRef.current = [...routeStackRef.current.slice(-29), prev];
    }
    setRoute(next);
  }, []);

  const isRouteStillValid = useCallback(
    (target: RouteState): boolean => {
      if (target.view === 'tab') return true;
      if (target.view === 'classDetail') {
        return state.classes.some((c) => c.id === target.classId);
      }
      if (target.view === 'sessionDetail') {
        return state.sessions.some((s) => s.id === target.sessionId);
      }
      if (target.view === 'take' || target.view === 'review') {
        return state.sessions.some(
          (s) => s.id === target.sessionId && s.status === 'in_progress',
        );
      }
      return true;
    },
    [state.classes, state.sessions],
  );

  const navigateBack = useCallback((): boolean => {
    const current = routeRef.current;

    if (current.view === 'review') {
      const stillInProgress = state.sessions.some(
        (s) => s.id === current.sessionId && s.status === 'in_progress',
      );
      if (stillInProgress) {
        setRoute({ view: 'take', sessionId: current.sessionId });
        return true;
      }
    }

    const stack = [...routeStackRef.current];
    while (stack.length > 0) {
      const candidate = stack.pop()!;
      if (isRouteStillValid(candidate) && !isSameRoute(candidate, current)) {
        routeStackRef.current = stack;
        setRoute(candidate);
        return true;
      }
    }
    routeStackRef.current = [];

    if (!(current.view === 'tab' && current.tab === 'home')) {
      setRoute({ view: 'tab', tab: 'home' });
      return true;
    }

    return false;
  }, [isRouteStillValid, state.sessions]);

  useBackHandler(true, navigateBack);

  const [importOpen, setImportOpen] = useState(false);
  const [importTargetClass, setImportTargetClass] = useState<ClassGroup | null>(null);

  const [chooserOpen, setChooserOpen] = useState(false);
  const [startTargetClassId, setStartTargetClassId] = useState<string | null>(null);
  const [startInitialSubjectId, setStartInitialSubjectId] = useState<string | null>(null);
  const [startFromChooser, setStartFromChooser] = useState(false);
  const [historyClassFilter, setHistoryClassFilter] = useState('all');
  const [historySubjectFilter, setHistorySubjectFilter] = useState('all');
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [swUpdateReady, setSwUpdateReady] = useState(false);
  const [swBannerDismissed, setSwBannerDismissed] = useState(false);
  const [installedVersion] = useState<InstalledAppVersion>(() => getInstalledAppVersion());
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateManifest | null>(null);
  const updateDismissedThisLaunchRef = useRef(false);

  useEffect(() => {
    return subscribeSwUpdate((ready) => {
      setSwUpdateReady(ready);
      if (ready) setSwBannerDismissed(false);
    });
  }, []);

  // Non-blocking startup update check on Android only; never delays or blocks opening the app
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    void checkForAppUpdate({ installedVersion }).then((result) => {
      if (cancelled || updateDismissedThisLaunchRef.current) return;
      if (result.status === 'update_available') {
        setAvailableUpdate(result.manifest);
        setUpdateModalOpen(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [installedVersion]);

  const handleManualUpdateCheck = useCallback(async (): Promise<UpdateCheckResult> => {
    const result = await checkForAppUpdate({ installedVersion });
    if (result.status === 'update_available') {
      setAvailableUpdate(result.manifest);
      setUpdateModalOpen(true);
    }
    return result;
  }, [installedVersion]);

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
  const handleRequestStartClass = (
    classId: string,
    fromChooser = false,
    initialSubjectId: string | null = null,
  ) => {
    if (state.activeDraftSession) {
      setChooserOpen(false);
      setStartTargetClassId(null);
      setStartInitialSubjectId(null);
      setBlockModalOpen(true);
      return;
    }
    const clsStudents = state.students.filter((s) => s.classId === classId);
    if (clsStudents.length === 0) {
      state.pushToast('This class needs a student roster before taking attendance.', {
        tone: 'warning',
      });
      setChooserOpen(false);
      navigateTo({ view: 'classDetail', classId });
      return;
    }
    setChooserOpen(false);
    setStartFromChooser(fromChooser);
    setStartInitialSubjectId(initialSubjectId);
    setStartTargetClassId(classId);
  };

  const handleConfirmStartAttendance = async (meta: {
    subjectId?: string;
    subject: string;
    notes: string;
    dateStr: string;
    timeStr: string;
  }) => {
    if (!startTargetClassId) return;
    if (!meta.subject.trim()) {
      state.pushToast('Please select or create a subject before starting attendance.', {
        tone: 'warning',
      });
      return;
    }
    const cls = state.classes.find((c) => c.id === startTargetClassId);
    if (!cls) return;
    const clsStudents = state.students.filter((s) => s.classId === cls.id);
    if (clsStudents.length === 0) {
      setStartTargetClassId(null);
      setStartInitialSubjectId(null);
      navigateTo({ view: 'classDetail', classId: cls.id });
      return;
    }

    const session = createAttendanceSession(cls, clsStudents, meta);
    const result = await state.startAttendanceLocked(session);
    setStartTargetClassId(null);
    setStartInitialSubjectId(null);

    if (!result.ok) {
      setBlockModalOpen(true);
      return;
    }

    navigateTo({ view: 'take', sessionId: result.session.id });
  };

  const handleOpenSubjectHistory = (classId: string, subjectId: string) => {
    setHistoryClassFilter(classId);
    setHistorySubjectFilter(subjectId);
    navigateTo({ view: 'tab', tab: 'history' });
  };

  const handleRemoveClassSafe = async (classId: string) => {
    await state.removeClass(classId);
    if (historyClassFilter === classId) {
      setHistoryClassFilter('all');
      setHistorySubjectFilter('all');
    }
  };

  const handleContinueActiveSession = (sessionId: string) => {
    setBlockModalOpen(false);
    navigateTo({ view: 'take', sessionId });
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
    navigateTo({ view: 'tab', tab: 'home' }, { clearStack: true });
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
    navigateTo({ view: 'classDetail', classId: targetId });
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
  const startTargetSubjects = useMemo(
    () => (startTargetClass ? getClassSubjects(startTargetClass, state.sessions) : []),
    [startTargetClass, state.sessions],
  );
  const startTargetDefaultSubjectId = useMemo(() => {
    if (startInitialSubjectId) return startInitialSubjectId;
    return startTargetClass ? getMostRecentSubjectId(startTargetClass, state.sessions) : null;
  }, [startInitialSubjectId, startTargetClass, state.sessions]);

  const currentSessionClass = currentSession
    ? state.classes.find((c) => c.id === currentSession.classId) ?? null
    : null;
  const currentSessionSubjects = useMemo(
    () => (currentSessionClass ? getClassSubjects(currentSessionClass, state.sessions) : []),
    [currentSessionClass, state.sessions],
  );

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
        onClick={() => {
          navigateBack();
        }}
      >
        <ArrowLeft size={20} />
      </button>
    ) : undefined;

  return (
    <>
      <AppShell
        activeTab={activeTab}
        onSelectTab={(tab) => navigateTo({ view: 'tab', tab })}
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
            onContinueActiveSession={handleContinueActiveSession}
            onRequestDiscardActiveSession={() => setBlockModalOpen(true)}
            onOpenClass={(classId, removeMode) =>
              navigateTo({ view: 'classDetail', classId, removeMode })
            }
            onOpenImportIntoClass={openImportIntoClass}
            onDeleteClass={handleRemoveClassSafe}
            onExportBackup={state.exportBackupNow}
            onOpenImport={openImportForNewClass}
            onGoToClasses={() => navigateTo({ view: 'tab', tab: 'classes' })}
          />
        ) : route.view === 'tab' && route.tab === 'classes' ? (
          <ClassesScreen
            classes={state.classes}
            students={state.students}
            sessions={state.sessions}
            onOpenClass={(classId, removeMode) =>
              navigateTo({ view: 'classDetail', classId, removeMode })
            }
            onOpenImport={openImportForNewClass}
            onOpenImportIntoClass={openImportIntoClass}
            onCreateManualClass={async (name, desc) => {
              const cls = await state.createClass(name, desc);
              state.pushToast(`Created class "${cls.name}".`, { tone: 'success' });
              navigateTo({ view: 'classDetail', classId: cls.id });
            }}
            onRenameClass={async (cls, name, description) => {
              await state.updateClass({ ...cls, name: name.trim(), description: description.trim() });
              state.pushToast('Class updated.', { tone: 'success' });
            }}
            onArchiveClass={state.archiveClass}
            onDeleteClass={handleRemoveClassSafe}
            onExportBackup={state.exportBackupNow}
          />
        ) : route.view === 'classDetail' && currentClass ? (
          <ClassDetailScreen
            key={`${currentClass.id}-${route.removeMode ? 'rm' : 'std'}`}
            cls={currentClass}
            students={state.students.filter((s) => s.classId === currentClass.id)}
            sessions={state.sessions}
            initialRemoveMode={Boolean(route.removeMode)}
            onBack={() => navigateBack()}
            onTakeAttendance={(id, subjectId) =>
              handleRequestStartClass(id, false, subjectId ?? null)
            }
            onOpenSubjectHistory={handleOpenSubjectHistory}
            onCreateSubject={state.createSubject}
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
            onDeleteClass={handleRemoveClassSafe}
            onExportBackup={state.exportBackupNow}
            onNotify={(msg) => state.pushToast(msg, { tone: 'success' })}
          />
        ) : route.view === 'take' && currentSession ? (
          <TakeAttendanceScreen
            session={currentSession}
            classSubjects={currentSessionSubjects}
            onCreateSubject={currentSessionClass ? state.createSubject : undefined}
            onUpdateSession={(next) => void state.updateActiveDraft(next)}
            onDiscardSession={() => setBlockModalOpen(true)}
            onProceedToReview={(ready) => {
              void state.updateActiveDraft(ready);
              navigateTo({ view: 'review', sessionId: ready.id });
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
              navigateBack();
            }}
            onConfirmSession={async (confirmed) => {
              await state.confirmSession(confirmed);
              state.pushToast(
                `Attendance saved for "${confirmed.classNameSnapshot}".`,
                { tone: 'success' },
              );
            }}
            onDoneAfterConfirm={() => {
              navigateTo({ view: 'tab', tab: 'home' }, { clearStack: true });
            }}
            onNotify={(msg) => state.pushToast(msg, { tone: 'success' })}
          />
        ) : route.view === 'tab' && route.tab === 'history' ? (
          <HistoryScreen
            classes={state.classes}
            sessions={state.sessions}
            classFilter={historyClassFilter}
            subjectFilter={historySubjectFilter}
            onChangeClassFilter={setHistoryClassFilter}
            onChangeSubjectFilter={setHistorySubjectFilter}
            onOpenSession={(sessionId) => navigateTo({ view: 'sessionDetail', sessionId })}
            onDeleteSession={state.removeSession}
            onExportBackup={state.exportBackupNow}
          />
        ) : route.view === 'sessionDetail' && currentSession ? (
          <SessionDetailScreen
            session={currentSession}
            classSubjects={currentSessionSubjects}
            onCreateSubject={currentSessionClass ? state.createSubject : undefined}
            onBack={() => navigateBack()}
            onUpdateSession={state.upsertSession}
            onDeleteSession={state.removeSession}
            onExportBackup={state.exportBackupNow}
            onNotify={(msg) => state.pushToast(msg, { tone: 'success' })}
          />
        ) : route.view === 'tab' && route.tab === 'settings' ? (
          <SettingsScreen
            settings={state.settings}
            storageRefreshKey={state.classes.length + state.students.length + state.sessions.length}
            installedVersion={installedVersion}
            onCheckForUpdate={handleManualUpdateCheck}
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
        onSelectClass={(id) => {
          if (state.activeDraftSession) {
            setChooserOpen(false);
            setBlockModalOpen(true);
            return;
          }
          setChooserOpen(false);
          navigateTo({ view: 'classDetail', classId: id });
        }}
        onOpenRoster={(classId) => navigateTo({ view: 'classDetail', classId })}
        onCreateImportClass={openImportForNewClass}
      />

      <StartAttendanceModal
        open={Boolean(startTargetClass)}
        cls={startTargetClass}
        studentCount={startTargetStudentCount}
        subjects={startTargetSubjects}
        defaultSubjectId={startTargetDefaultSubjectId}
        showBackToChooser={startFromChooser}
        onBack={() => {
          setStartTargetClassId(null);
          setStartInitialSubjectId(null);
          setChooserOpen(true);
        }}
        onClose={() => {
          setStartTargetClassId(null);
          setStartInitialSubjectId(null);
        }}
        onCreateSubject={state.createSubject}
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

      <AppUpdateModal
        open={updateModalOpen}
        installed={installedVersion}
        manifest={availableUpdate}
        onLater={() => {
          updateDismissedThisLaunchRef.current = true;
          setUpdateModalOpen(false);
        }}
        onOpenDownload={openUpdateDownloadInBrowser}
      />

      <ToastHost toasts={state.toasts} onDismiss={state.dismissToast} />
    </>
  );
};
export default App;

