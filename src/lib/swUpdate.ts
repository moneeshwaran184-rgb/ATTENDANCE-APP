import { registerSW } from 'virtual:pwa-register';
import { Capacitor } from '@capacitor/core';

type UpdateListener = (ready: boolean) => void;

let updateReady = false;
let applyUpdateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
const listeners = new Set<UpdateListener>();

function emit(ready: boolean) {
  updateReady = ready;
  for (const listener of listeners) {
    listener(ready);
  }
}

export function initServiceWorker(): void {
  // Native Capacitor builds load bundled local assets directly; skip web SW registration inside APK
  if (Capacitor.isNativePlatform()) return;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  applyUpdateFn = registerSW({
    immediate: true,
    onNeedRefresh() {
      emit(true);
    },
    onOfflineReady() {
      console.info('[RollCall] App and offline assets are cached for offline use.');
    },
  });
}

export function subscribeSwUpdate(listener: UpdateListener): () => void {
  listeners.add(listener);
  listener(updateReady);
  return () => {
    listeners.delete(listener);
  };
}

export async function applyPendingUpdate(): Promise<void> {
  if (applyUpdateFn) {
    await applyUpdateFn(true);
  } else {
    window.location.reload();
  }
}
