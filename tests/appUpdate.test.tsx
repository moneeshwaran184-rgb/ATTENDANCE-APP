import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { Capacitor } from '@capacitor/core';
import * as appUpdateMod from '../src/lib/appUpdate';
import {
  checkForAppUpdate,
  evaluateUpdateManifest,
  isSafeReleaseDownloadUrl,
  openUpdateDownloadInBrowser,
} from '../src/lib/appUpdate';
import { AppUpdateModal } from '../src/components/AppUpdateModal';
import { dispatchBackNavigation } from '../src/lib/backNavigation';
import { clearAllData } from '../src/db/storage';
import { App } from '../src/App';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(element: React.ReactElement): { container: HTMLDivElement; root: Root } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return { container, root };
}

describe('App update check logic', () => {
  const originalOnLine = navigator.onLine;

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', {
      value: originalOnLine,
      configurable: true,
    });
    vi.restoreAllMocks();
    delete window.RollCallNative;
  });

  it('defaults UPDATE_MANIFEST_URL to the deployed HTTPS website update.json', () => {
    expect(appUpdateMod.UPDATE_MANIFEST_URL).toBe(
      'https://attendance-app-web-psi.vercel.app/update.json',
    );
  });

  it('rejects debug APKs and non-HTTPS download URLs', () => {
    expect(isSafeReleaseDownloadUrl('https://rollcall.example/downloads/rollcall-release.apk')).toBe(true);
    expect(isSafeReleaseDownloadUrl('http://rollcall.example/downloads/rollcall-release.apk')).toBe(false);
    expect(isSafeReleaseDownloadUrl('https://rollcall.example/downloads/rollcall-debug.apk')).toBe(false);
    expect(isSafeReleaseDownloadUrl('https://rollcall.example/downloads/app-debug.apk')).toBe(false);
    expect(isSafeReleaseDownloadUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeReleaseDownloadUrl('')).toBe(false);
  });

  it('treats empty manifest URL and disabled manifests as no update, and validates the live website update.json', async () => {
    const fetchMock = vi.fn();
    const emptyRes = await checkForAppUpdate({
      manifestUrl: '',
      installedVersion: { versionCode: 1, versionName: '1.0' },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(emptyRes.status).toBe('disabled');
    expect(fetchMock).not.toHaveBeenCalled();

    const disabledEval = evaluateUpdateManifest(
      { enabled: false, versionCode: 1, versionName: '1.0', downloadUrl: '' },
      { versionCode: 1, versionName: '1.0' },
    );
    expect(disabledEval.status).toBe('disabled');

    const websiteManifestPath = 'e:/complete site/ATTENDANCE APP WEB/update.json';
    const raw = JSON.parse(fs.readFileSync(websiteManifestPath, 'utf8'));
    const newerEval = evaluateUpdateManifest(raw, { versionCode: 1, versionName: '1.0' });
    expect(newerEval.status).toBe('update_available');
    const currentEval = evaluateUpdateManifest(raw, { versionCode: raw.versionCode, versionName: raw.versionName });
    expect(currentEval.status).toBe('up_to_date');
  });

  it('handles offline, timeout, network failure, and HTTP errors cleanly without throwing', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const offlineRes = await checkForAppUpdate({
      manifestUrl: 'https://rollcall.example/update.json',
      installedVersion: { versionCode: 1, versionName: '1.0' },
    });
    expect(offlineRes.status).toBe('error');

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });

    const netFail = await checkForAppUpdate({
      manifestUrl: 'https://rollcall.example/update.json',
      installedVersion: { versionCode: 1, versionName: '1.0' },
      fetchImpl: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch,
    });
    expect(netFail.status).toBe('error');

    const httpFail = await checkForAppUpdate({
      manifestUrl: 'https://rollcall.example/update.json',
      installedVersion: { versionCode: 1, versionName: '1.0' },
      fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 503 }) as unknown as typeof fetch,
    });
    expect(httpFail.status).toBe('error');

    const timeoutRes = await checkForAppUpdate({
      manifestUrl: 'https://rollcall.example/update.json',
      timeoutMs: 15,
      installedVersion: { versionCode: 1, versionName: '1.0' },
      fetchImpl: ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })) as unknown as typeof fetch,
    });
    expect(timeoutRes.status).toBe('error');
    if (timeoutRes.status === 'error') {
      expect(timeoutRes.message).toMatch(/timed out/i);
    }
  });

  it('compares versionCode accurately and blocks debug APK manifest targets', async () => {
    const currentRes = await checkForAppUpdate({
      manifestUrl: 'https://rollcall.example/update.json',
      installedVersion: { versionCode: 6, versionName: '6.0' },
      fetchImpl: vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          enabled: true,
          versionCode: 6,
          versionName: '6.0',
          releaseNotes: 'Already current',
          downloadUrl: 'https://rollcall.example/downloads/rollcall-release.apk',
        }),
      }) as unknown as typeof fetch,
    });
    expect(currentRes.status).toBe('up_to_date');

    const debugTargetRes = await checkForAppUpdate({
      manifestUrl: 'https://rollcall.example/update.json',
      installedVersion: { versionCode: 1, versionName: '1.0' },
      fetchImpl: vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          enabled: true,
          versionCode: 2,
          versionName: '2.0',
          releaseNotes: 'Debug build should be ignored',
          downloadUrl: 'https://rollcall.example/downloads/rollcall-debug.apk',
        }),
      }) as unknown as typeof fetch,
    });
    expect(debugTargetRes.status).toBe('disabled');

    const newerRes = await checkForAppUpdate({
      manifestUrl: 'https://rollcall.example/update.json',
      installedVersion: { versionCode: 5, versionName: '5.0' },
      fetchImpl: vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          enabled: true,
          versionCode: 6,
          versionName: '6.0',
          releaseNotes: 'Signed release update with bug fixes',
          downloadUrl: 'https://rollcall.example/downloads/rollcall-release.apk',
        }),
      }) as unknown as typeof fetch,
    });
    expect(newerRes.status).toBe('update_available');
    if (newerRes.status === 'update_available') {
      expect(newerRes.manifest.versionCode).toBe(6);
      expect(newerRes.manifest.downloadUrl).toBe('https://rollcall.example/downloads/rollcall-release.apk');
    }
  });

  it('hands off HTTPS update downloads to native browser bridge on Android', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const openExternalUrl = vi.fn().mockReturnValue(true);
    window.RollCallNative = { openExternalUrl };

    expect(openUpdateDownloadInBrowser('https://rollcall.example/downloads/rollcall-release.apk')).toBe(true);
    expect(openExternalUrl).toHaveBeenCalledWith('https://rollcall.example/downloads/rollcall-release.apk');

    expect(openUpdateDownloadInBrowser('https://rollcall.example/downloads/rollcall-debug.apk')).toBe(false);
    expect(openExternalUrl).toHaveBeenCalledTimes(1);
  });
});

describe('AppUpdateModal and startup integration', () => {
  const mountedRoots: Array<{ container: HTMLDivElement; root: Root }> = [];

  beforeEach(async () => {
    await clearAllData();
  });

  afterEach(() => {
    while (mountedRoots.length > 0) {
      const { container, root } = mountedRoots.pop()!;
      act(() => {
        root.unmount();
      });
      container.remove();
    }
    vi.restoreAllMocks();
    delete window.RollCallNative;
  });

  it('shows Retry when opening the browser fails and handles Later & Back cleanly', () => {
    const onLater = vi.fn();
    const onOpenDownload = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);

    const m = mount(
      <AppUpdateModal
        open={true}
        installed={{ versionCode: 5, versionName: '5.0' }}
        manifest={{
          enabled: true,
          versionCode: 6,
          versionName: '6.0',
          releaseNotes: 'Bug fixes and speed improvements',
          downloadUrl: 'https://rollcall.example/downloads/rollcall-release.apk',
        }}
        onLater={onLater}
        onOpenDownload={onOpenDownload}
      />,
    );
    mountedRoots.push(m);

    expect(m.container.textContent).toContain('v6.0');
    expect(m.container.textContent).toContain('v5.0');
    expect(m.container.textContent).toContain('Bug fixes and speed improvements');

    // First tap fails -> shows inline error and Retry button
    const updateBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Update'),
    )!;
    act(() => {
      updateBtn.click();
    });
    expect(m.container.textContent).toContain('Could not open your browser');
    const retryBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    )!;
    act(() => {
      retryBtn.click();
    });
    expect(onOpenDownload).toHaveBeenCalledTimes(2);
    expect(m.container.textContent).not.toContain('Could not open your browser');

    // Android Back behaves like Later
    act(() => {
      expect(dispatchBackNavigation()).toBe(true);
    });
    expect(onLater).toHaveBeenCalledTimes(1);
  });

  it('keeps RollCall usable on startup with internet disabled and renders manual Settings check', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    window.RollCallNative = {
      getAppVersionInfo: () => JSON.stringify({ versionCode: 5, versionName: '5.0' }),
    };

    const appMount = mount(<App />);
    mountedRoots.push(appMount);

    for (let i = 0; i < 20; i += 1) {
      if (appMount.container.textContent?.includes('Choose a class to take attendance')) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 25));
      });
    }

    // No blocking modal on startup
    expect(appMount.container.textContent).toContain('Choose a class to take attendance');
    expect(appMount.container.textContent).not.toContain('Update available');

    // Settings displays installed version and manual Check for updates
    const settingsBtn = Array.from(appMount.container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Settings',
    )!;
    act(() => {
      settingsBtn.click();
    });
    expect(appMount.container.textContent).toContain('App updates');
    expect(appMount.container.textContent).toContain('v5.0');
    expect(appMount.container.textContent).toContain('Check for updates');
  });

  it('shows Update/Later on startup when manifest has a higher version and does not re-prompt after Later', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    window.RollCallNative = {
      getAppVersionInfo: () => JSON.stringify({ versionCode: 5, versionName: '5.0' }),
    };
    const checkSpy = vi.spyOn(appUpdateMod, 'checkForAppUpdate').mockResolvedValue({
      status: 'update_available',
      installed: { versionCode: 5, versionName: '5.0' },
      manifest: {
        enabled: true,
        versionCode: 6,
        versionName: '6.0',
        releaseNotes: 'Performance improvements',
        downloadUrl: 'https://rollcall.example/downloads/rollcall-release.apk',
      },
    });

    const appMount = mount(<App />);
    mountedRoots.push(appMount);

    for (let i = 0; i < 20; i += 1) {
      if (appMount.container.textContent?.includes('Update available')) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 25));
      });
    }

    expect(checkSpy).toHaveBeenCalledTimes(1);
    expect(appMount.container.textContent).toContain('Update available');
    expect(appMount.container.textContent).toContain('v6.0');
    expect(appMount.container.textContent).toContain('Performance improvements');

    // Choosing Later dismisses the dialog and leaves RollCall completely usable
    const laterBtn = Array.from(appMount.container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Later',
    )!;
    act(() => {
      laterBtn.click();
    });
    expect(appMount.container.textContent).not.toContain('Update available');
    expect(appMount.container.textContent).toContain('Choose a class to take attendance');

    // Switching tabs does NOT re-trigger the update check or re-prompt
    const classesTab = Array.from(appMount.container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Classes',
    )!;
    act(() => {
      classesTab.click();
    });
    expect(appMount.container.textContent).not.toContain('Update available');
    expect(checkSpy).toHaveBeenCalledTimes(1);
  });
});
