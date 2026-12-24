import { Capacitor } from '@capacitor/core';

/**
 * Public HTTPS URL of the RollCall website update manifest (update.json).
 * Defaults to the deployed RollCall website; override via VITE_UPDATE_MANIFEST_URL if needed.
 */
export const UPDATE_MANIFEST_URL = (
  (import.meta.env?.VITE_UPDATE_MANIFEST_URL as string | undefined) ??
  'https://attendance-app-web-psi.vercel.app/update.json'
).trim();

const DEFAULT_TIMEOUT_MS = 5000;

export interface InstalledAppVersion {
  versionCode: number;
  versionName: string;
}

export interface UpdateManifest {
  enabled?: boolean;
  versionCode: number;
  versionName: string;
  releaseNotes?: string;
  downloadUrl: string;
  apkSha256?: string;
}

export type UpdateCheckResult =
  | { status: 'disabled'; installed: InstalledAppVersion; message: string }
  | { status: 'up_to_date'; installed: InstalledAppVersion; latest?: UpdateManifest }
  | { status: 'update_available'; installed: InstalledAppVersion; manifest: UpdateManifest }
  | { status: 'error'; installed: InstalledAppVersion; message: string };

interface RollCallNativeApi {
  getAppVersionInfo?: () => string;
  openExternalUrl?: (url: string) => boolean;
}

declare global {
  interface Window {
    RollCallNative?: RollCallNativeApi;
  }
}

const FALLBACK_VERSION: InstalledAppVersion = {
  versionCode: 1,
  versionName: '1.0',
};

export function getInstalledAppVersion(): InstalledAppVersion {
  try {
    const raw = window.RollCallNative?.getAppVersionInfo?.();
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = JSON.parse(raw) as Partial<InstalledAppVersion>;
      if (
        typeof parsed.versionCode === 'number' &&
        Number.isFinite(parsed.versionCode) &&
        parsed.versionCode >= 1 &&
        typeof parsed.versionName === 'string' &&
        parsed.versionName.trim()
      ) {
        return {
          versionCode: Math.floor(parsed.versionCode),
          versionName: parsed.versionName.trim(),
        };
      }
    }
  } catch {
    // Fallback to default version metadata below
  }
  return FALLBACK_VERSION;
}

/**
 * Only allow HTTPS download URLs and never offer a debug APK as an in-app update target.
 */
export function isSafeReleaseDownloadUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (!parsed.hostname) return false;
    if (/(-debug\.apk|\/app-debug\.apk)$/i.test(parsed.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function evaluateUpdateManifest(
  raw: unknown,
  installed: InstalledAppVersion,
): UpdateCheckResult {
  if (!raw || typeof raw !== 'object') {
    return {
      status: 'error',
      installed,
      message: 'Update manifest could not be read.',
    };
  }

  const obj = raw as Partial<UpdateManifest>;

  // Disabled manifests safely report no update available (never point users to debug APKs)
  if (obj.enabled === false) {
    return {
      status: 'disabled',
      installed,
      message: 'No signed release update is published yet.',
    };
  }

  if (
    typeof obj.versionCode !== 'number' ||
    !Number.isInteger(obj.versionCode) ||
    obj.versionCode < 1 ||
    typeof obj.versionName !== 'string' ||
    !obj.versionName.trim()
  ) {
    return {
      status: 'error',
      installed,
      message: 'Update manifest is missing valid version information.',
    };
  }

  const cleanDownloadUrl = typeof obj.downloadUrl === 'string' ? obj.downloadUrl.trim() : '';
  const manifest: UpdateManifest = {
    enabled: obj.enabled,
    versionCode: obj.versionCode,
    versionName: obj.versionName.trim(),
    releaseNotes: typeof obj.releaseNotes === 'string' ? obj.releaseNotes.trim() : '',
    downloadUrl: cleanDownloadUrl,
    apkSha256: typeof obj.apkSha256 === 'string' ? obj.apkSha256.trim() : '',
  };

  if (manifest.versionCode <= installed.versionCode) {
    return {
      status: 'up_to_date',
      installed,
      latest: manifest,
    };
  }

  if (!isSafeReleaseDownloadUrl(manifest.downloadUrl)) {
    return {
      status: 'disabled',
      installed,
      message: 'No signed release APK download URL is configured yet.',
    };
  }

  return {
    status: 'update_available',
    installed,
    manifest,
  };
}

export async function checkForAppUpdate(options: {
  manifestUrl?: string;
  timeoutMs?: number;
  installedVersion?: InstalledAppVersion;
  fetchImpl?: typeof fetch;
} = {}): Promise<UpdateCheckResult> {
  const installed = options.installedVersion ?? getInstalledAppVersion();
  const manifestUrl = (options.manifestUrl ?? UPDATE_MANIFEST_URL).trim();

  if (!manifestUrl) {
    return {
      status: 'disabled',
      installed,
      message: 'Update manifest URL is not configured yet.',
    };
  }

  try {
    const parsedUrl = new URL(manifestUrl);
    if (parsedUrl.protocol !== 'https:') {
      return {
        status: 'error',
        installed,
        message: 'Update check URL must use HTTPS.',
      };
    }
  } catch {
    return {
      status: 'error',
      installed,
      message: 'Update check URL is invalid.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'error',
      installed,
      message: 'No internet connection. You can continue using RollCall offline.',
    };
  }

  const fetchFn = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchFn) {
    return {
      status: 'error',
      installed,
      message: 'Update check is not available in this environment.',
    };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(manifestUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        status: 'error',
        installed,
        message: `Could not reach update info (HTTP ${response.status}).`,
      };
    }
    const json: unknown = await response.json();
    return evaluateUpdateManifest(json, installed);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      status: 'error',
      installed,
      message: isAbort
        ? 'Update check timed out. You can continue using RollCall offline.'
        : 'Could not reach the update server. You can continue using RollCall offline.',
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Hand off the HTTPS APK download URL to the phone's browser.
 * Never requests REQUEST_INSTALL_PACKAGES and never attempts silent installation.
 */
export function openUpdateDownloadInBrowser(url: string): boolean {
  if (!isSafeReleaseDownloadUrl(url)) {
    return false;
  }
  try {
    if (Capacitor.isNativePlatform() && window.RollCallNative?.openExternalUrl) {
      return Boolean(window.RollCallNative.openExternalUrl(url.trim()));
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      const opened = window.open(url.trim(), '_blank', 'noopener,noreferrer');
      return opened !== null;
    }
    return false;
  } catch {
    return false;
  }
}
