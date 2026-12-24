import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  AttendanceSession,
  ClassGroup,
  ClassSubject,
  RosterSortMode,
  Student,
  ToastMessage,
} from '../types';
import {
  ActiveSessionConflictError,
  DEFAULT_SETTINGS,
  clearAllData,
  confirmActiveSession,
  createActiveSessionLocked,
  deleteClassCompletely,
  deleteSession,
  deleteStudent,
  deleteStudentsBulk,
  discardInProgressSession,
  exportBackupPayload,
  loadAllData,
  loadDemoData,
  putClass,
  putSession,
  putStudent,
  putStudentsBulk,
  replaceClassStudents,
  restoreBackupPayload,
  saveSettings,
  updateActiveDraftIfCurrent,
} from '../db/storage';
import { getActiveDraftSession, normalizeSubjectKey, triggerTextDownload } from '../lib/attendance';
import { createId, getLocalDateStr } from '../lib/id';
import type { BackupPayload } from '../types';

const SYNC_CHANNEL_NAME = 'rollcall-sync';

export function useAppState() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [classes, setClasses] = useState<ClassGroup[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);

  const notifyOtherTabs = useCallback(() => {
    try {
      syncChannelRef.current?.postMessage({ type: 'refresh', at: Date.now() });
    } catch {
      // Ignore BroadcastChannel errors on restricted browsers
    }
  }, []);

  const activeDraftSession = useMemo(() => getActiveDraftSession(sessions), [sessions]);

  const pushToast = useCallback(
    (
      text: string,
      options?: { tone?: ToastMessage['tone']; undoLabel?: string; onUndo?: () => void },
    ) => {
      const id = createId('toast');
      const msg: ToastMessage = {
        id,
        text,
        tone: options?.tone ?? 'info',
        undoLabel: options?.undoLabel,
        onUndo: options?.onUndo,
      };
      setToasts((prev) => [...prev.slice(-2), msg]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, options?.onUndo ? 6500 : 3800);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await loadAllData();
      setClasses(data.classes);
      setStudents(data.students);
      setSessions(data.sessions);
      setSettings(data.settings);
      setLoadError(null);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setLoadError(
        `Could not read local device storage (${detail}). Your browser may be in a restricted mode or out of storage space.`,
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Cross-tab synchronization so stale browser tabs always reflect the active-session lock
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let channel: BroadcastChannel | null = null;
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      syncChannelRef.current = channel;
      channel.onmessage = () => {
        void refresh();
      };
    }
    const onFocus = () => {
      void refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      channel?.close();
      syncChannelRef.current = null;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Apply theme & accessibility attributes to <html>
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const prefersDark =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-color-scheme: dark)').matches;
      const resolved =
        settings.theme === 'system' ? (prefersDark ? 'dark' : 'light') : settings.theme;
      root.setAttribute('data-theme', resolved);
      root.setAttribute('data-contrast', settings.highContrast ? 'high' : 'normal');
      root.setAttribute('data-large-text', settings.largeText ? 'true' : 'false');
      root.setAttribute('data-reduced-motion', settings.reducedMotion ? 'true' : 'false');
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', resolved === 'dark' ? '#1a110f' : '#8f4c38');
      }
    };
    apply();
    if (settings.theme === 'system' && window.matchMedia) {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = () => apply();
      mql.addEventListener?.('change', listener);
      return () => mql.removeEventListener?.('change', listener);
    }
  }, [settings.theme, settings.highContrast, settings.largeText, settings.reducedMotion]);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      void saveSettings(next).catch(() => {});
      return next;
    });
  }, []);

  const createClass = useCallback(
    async (name: string, description = ''): Promise<ClassGroup> => {
      const nowIso = new Date().toISOString();
      const cls: ClassGroup = {
        id: createId('cls'),
        name: name.trim(),
        description: description.trim(),
        archived: false,
        sortMode: 'original',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await putClass(cls);
      setClasses((prev) => [cls, ...prev]);
      return cls;
    },
    [],
  );

  const updateClass = useCallback(async (cls: ClassGroup) => {
    const updated = { ...cls, updatedAt: new Date().toISOString() };
    await putClass(updated);
    setClasses((prev) =>
      prev.map((c) => (c.id === updated.id ? updated : c)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    );
  }, []);

  const setClassSortMode = useCallback(
    async (classId: string, sortMode: RosterSortMode) => {
      const target = classes.find((c) => c.id === classId);
      if (!target) return;
      await updateClass({ ...target, sortMode });
    },
    [classes, updateClass],
  );

  const createSubject = useCallback(
    async (classId: string, rawName: string): Promise<ClassSubject> => {
      const name = rawName.trim().replace(/\s+/g, ' ');
      if (!name) {
        throw new Error('Please enter a subject name.');
      }
      const target = classes.find((c) => c.id === classId);
      if (!target) {
        throw new Error('Class not found.');
      }
      const existingList = target.subjects ?? [];
      const key = normalizeSubjectKey(name);
      const duplicate = existingList.find((s) => normalizeSubjectKey(s.name) === key);
      if (duplicate) {
        return duplicate;
      }
      const nowIso = new Date().toISOString();
      const created: ClassSubject = {
        id: createId('subj'),
        name,
        createdAt: nowIso,
      };
      const updatedClass: ClassGroup = {
        ...target,
        subjects: [...existingList, created],
        updatedAt: nowIso,
      };
      await putClass(updatedClass);
      setClasses((prev) =>
        prev
          .map((c) => (c.id === updatedClass.id ? updatedClass : c))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      );
      notifyOtherTabs();
      return created;
    },
    [classes, notifyOtherTabs],
  );

  const archiveClass = useCallback(
    async (classId: string, archived: boolean) => {
      const target = classes.find((c) => c.id === classId);
      if (!target) return;
      await updateClass({ ...target, archived });
      pushToast(
        archived
          ? `"${target.name}" archived. Attendance history is kept safely.`
          : `"${target.name}" restored to active classes.`,
        { tone: 'success' },
      );
    },
    [classes, updateClass, pushToast],
  );

  const removeClass = useCallback(
    async (classId: string) => {
      const target = classes.find((c) => c.id === classId);
      await deleteClassCompletely(classId);
      setClasses((prev) => prev.filter((c) => c.id !== classId));
      setStudents((prev) => prev.filter((s) => s.classId !== classId));
      setSessions((prev) => prev.filter((s) => s.classId !== classId));
      notifyOtherTabs();
      pushToast(
        target
          ? `Deleted "${target.name}", its roster, and its attendance history.`
          : 'Class deleted.',
        { tone: 'info' },
      );
    },
    [classes, notifyOtherTabs, pushToast],
  );

  const addStudentsBulk = useCallback(
    async (
      classId: string,
      entries: Array<{ name: string; rollNumber: string; studentId: string }>,
    ) => {
      const nowIso = new Date().toISOString();
      const existingCount = students
        .filter((s) => s.classId === classId)
        .reduce((max, s) => Math.max(max, s.orderIndex + 1), 0);

      const newStudents: Student[] = entries.map((e, idx) => ({
        id: createId('stu'),
        classId,
        name: e.name.trim(),
        rollNumber: e.rollNumber.trim(),
        studentId: e.studentId.trim(),
        orderIndex: existingCount + idx,
        createdAt: nowIso,
        updatedAt: nowIso,
      }));
      await putStudentsBulk(newStudents);
      setStudents((prev) => [...prev, ...newStudents].sort((a, b) => a.orderIndex - b.orderIndex));
      return newStudents;
    },
    [students],
  );

  const saveStudent = useCallback(async (student: Student) => {
    const updated = { ...student, updatedAt: new Date().toISOString() };
    await putStudent(updated);
    setStudents((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      const next = exists ? prev.map((s) => (s.id === updated.id ? updated : s)) : [...prev, updated];
      return next.sort((a, b) => a.orderIndex - b.orderIndex);
    });
  }, []);

  const removeStudentWithUndo = useCallback(
    async (student: Student) => {
      await deleteStudent(student.id);
      setStudents((prev) => prev.filter((s) => s.id !== student.id));
      notifyOtherTabs();
      pushToast(`Removed "${student.name}" from roster. Past attendance snapshots are preserved.`, {
        tone: 'info',
        undoLabel: 'Undo',
        onUndo: () => {
          void putStudent(student).then(() => {
            setStudents((prev) => [...prev, student].sort((a, b) => a.orderIndex - b.orderIndex));
            notifyOtherTabs();
          });
        },
      });
    },
    [notifyOtherTabs, pushToast],
  );

  const removeStudentsBulk = useCallback(
    async (classId: string, studentIds: string[]) => {
      if (studentIds.length === 0) return;
      const cls = classes.find((c) => c.id === classId);
      const idSet = new Set(studentIds);
      const removed = await deleteStudentsBulk(classId, studentIds);
      setStudents((prev) => prev.filter((s) => !(s.classId === classId && idSet.has(s.id))));
      notifyOtherTabs();
      pushToast(
        `Removed ${removed} student${removed === 1 ? '' : 's'} from "${cls?.name ?? 'class'}". Past attendance snapshots are preserved.`,
        { tone: 'info' },
      );
    },
    [classes, notifyOtherTabs, pushToast],
  );

  const reorderStudents = useCallback(
    async (classId: string, orderedStudents: Student[]) => {
      const nowIso = new Date().toISOString();
      const reindexed = orderedStudents.map((s, idx) => ({
        ...s,
        orderIndex: idx,
        updatedAt: nowIso,
      }));
      await replaceClassStudents(classId, reindexed);
      setStudents((prev) => [
        ...prev.filter((s) => s.classId !== classId),
        ...reindexed,
      ].sort((a, b) => a.orderIndex - b.orderIndex));
    },
    [],
  );

  const startAttendanceLocked = useCallback(
    async (
      session: AttendanceSession,
    ): Promise<{ ok: true; session: AttendanceSession } | { ok: false; conflict: AttendanceSession }> => {
      try {
        const created = await createActiveSessionLocked(session);
        setSessions((prev) =>
          [created, ...prev.filter((s) => s.id !== created.id)].sort((a, b) =>
            b.timestampIso.localeCompare(a.timestampIso),
          ),
        );
        notifyOtherTabs();
        return { ok: true, session: created };
      } catch (err) {
        if (err instanceof ActiveSessionConflictError) {
          await refresh();
          return { ok: false, conflict: err.activeSession };
        }
        throw err;
      }
    },
    [notifyOtherTabs, refresh],
  );

  const updateActiveDraft = useCallback(
    async (session: AttendanceSession): Promise<boolean> => {
      const updated = await updateActiveDraftIfCurrent(session);
      if (!updated) {
        await refresh();
        return false;
      }
      setSessions((prev) =>
        prev
          .map((s) => (s.id === updated.id ? updated : s))
          .sort((a, b) => b.timestampIso.localeCompare(a.timestampIso)),
      );
      notifyOtherTabs();
      return true;
    },
    [notifyOtherTabs, refresh],
  );

  const confirmSession = useCallback(
    async (session: AttendanceSession): Promise<AttendanceSession> => {
      const confirmed = await confirmActiveSession(session);
      setSessions((prev) => {
        const exists = prev.some((s) => s.id === confirmed.id);
        const next = exists
          ? prev.map((s) => (s.id === confirmed.id ? confirmed : s))
          : [confirmed, ...prev];
        return next.sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));
      });
      notifyOtherTabs();
      return confirmed;
    },
    [notifyOtherTabs],
  );

  const discardActiveSession = useCallback(
    async (sessionId: string): Promise<boolean> => {
      const discarded = await discardInProgressSession(sessionId);
      await refresh();
      notifyOtherTabs();
      return discarded;
    },
    [refresh, notifyOtherTabs],
  );

  const upsertSession = useCallback(
    async (session: AttendanceSession) => {
      await putSession(session);
      setSessions((prev) => {
        const exists = prev.some((s) => s.id === session.id);
        const next = exists
          ? prev.map((s) => (s.id === session.id ? session : s))
          : [session, ...prev];
        return next.sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));
      });
      notifyOtherTabs();
    },
    [notifyOtherTabs],
  );

  const removeSession = useCallback(
    async (sessionId: string) => {
      await deleteSession(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      notifyOtherTabs();
      pushToast('Attendance session deleted. The class roster and other history remain intact.', {
        tone: 'info',
      });
    },
    [notifyOtherTabs, pushToast],
  );

  const exportBackupNow = useCallback(async () => {
    const payload = await exportBackupPayload();
    const filename = `RollCall_Backup_${getLocalDateStr()}.json`;
    triggerTextDownload(filename, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
    await updateSettings({ lastBackupAt: payload.exportedAt });
    pushToast(`Saved backup file ${filename}`, { tone: 'success' });
  }, [updateSettings, pushToast]);

  const importBackup = useCallback(
    async (payload: BackupPayload, mode: 'merge' | 'replace') => {
      await restoreBackupPayload(payload, mode);
      await refresh();
      pushToast(
        mode === 'replace'
          ? 'Backup restored (existing data replaced).'
          : 'Backup merged into your local records.',
        { tone: 'success' },
      );
    },
    [refresh, pushToast],
  );

  const seedDemo = useCallback(async () => {
    const result = await loadDemoData();
    await refresh();
    pushToast('Demo class added with generic sample names.', { tone: 'success' });
    return result.classId;
  }, [refresh, pushToast]);

  const wipeEverything = useCallback(async () => {
    await clearAllData();
    await refresh();
    pushToast('All local data cleared.', { tone: 'info' });
  }, [refresh, pushToast]);

  return {
    loading,
    loadError,
    classes,
    students,
    sessions,
    activeDraftSession,
    settings,
    isOnline,
    toasts,
    pushToast,
    dismissToast,
    refresh,
    updateSettings,
    createClass,
    updateClass,
    setClassSortMode,
    createSubject,
    archiveClass,
    removeClass,
    addStudentsBulk,
    saveStudent,
    removeStudentWithUndo,
    removeStudentsBulk,
    reorderStudents,
    startAttendanceLocked,
    updateActiveDraft,
    confirmSession,
    discardActiveSession,
    upsertSession,
    removeSession,
    exportBackupNow,
    importBackup,
    seedDemo,
    wipeEverything,
  };
}
