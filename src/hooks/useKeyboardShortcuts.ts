import { useEffect } from 'react';

export interface AttendanceShortcutHandlers {
  enabled: boolean;
  onPrev: () => void;
  onNext: () => void;
  onPresent: () => void;
  onAbsent: () => void;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return false;
}

export function useAttendanceShortcuts({
  enabled,
  onPrev,
  onNext,
  onPresent,
  onAbsent,
}: AttendanceShortcutHandlers): void {
  useEffect(() => {
    if (!enabled) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onNext();
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        onPresent();
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        onAbsent();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled, onPrev, onNext, onPresent, onAbsent]);
}
