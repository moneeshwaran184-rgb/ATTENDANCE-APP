import { Capacitor } from '@capacitor/core';

/**
 * Convert a Blob/Uint8Array into a plain base64 string (without data URL prefix).
 */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Save or share a generated file (absentee PDF, CSV export, JSON backup) cleanly on BOTH:
 * - Desktop / mobile browsers & installed PWA (uses standard Blob download link)
 * - Native Android Capacitor app (writes to private app Cache directory and opens
 *   the Android Share/Save sheet so no broad storage permission is required)
 */
export async function saveGeneratedBytes(
  filename: string,
  bytes: Uint8Array,
  mimeType: string,
  dialogTitle = 'Save file',
): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share'),
    ]);

    const base64Data = bytesToBase64(bytes);
    const writeResult = await Filesystem.writeFile({
      path: filename,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });

    await Share.share({
      title: filename,
      url: writeResult.uri,
      dialogTitle,
    });
    return;
  }

  // Copy into a plain ArrayBuffer-backed Uint8Array for strict BlobPart compatibility
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function saveGeneratedText(
  filename: string,
  content: string,
  mimeType = 'text/csv;charset=utf-8',
  dialogTitle = 'Save file',
): Promise<void> {
  const bytes = new TextEncoder().encode(content);
  await saveGeneratedBytes(filename, bytes, mimeType, dialogTitle);
}
