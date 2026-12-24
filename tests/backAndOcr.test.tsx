import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { dispatchBackNavigation, registerBackHandler } from '../src/lib/backNavigation';
import { computeOcrRenderScale, extractOcrLinesFromResult } from '../src/lib/pdfImport';
import { parseOcrLinesToRows } from '../src/lib/importer';
import { clearAllData, putClass, putSession, putStudentsBulk } from '../src/db/storage';
import { createAttendanceSession, setStudentMark } from '../src/lib/attendance';
import { App } from '../src/App';
import type { ClassGroup, ClassSubject, Student } from '../src/types';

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

describe('Offline scanned-PDF OCR helpers and bundled assets', () => {
  it('bounds OCR render scale on normal, tall, and low-memory Android devices', () => {
    const standard = computeOcrRenderScale(612, 792, false);
    expect(612 * standard).toBeLessThanOrEqual(1450.5);
    expect(792 * standard).toBeLessThanOrEqual(2000.5);
    expect(612 * standard * 792 * standard).toBeLessThanOrEqual(2_400_500);

    // Extremely tall page stays strictly memory-bounded
    const tall = computeOcrRenderScale(600, 4000, false);
    expect(4000 * tall).toBeLessThanOrEqual(2000.5);
    expect(600 * tall * 4000 * tall).toBeLessThanOrEqual(2_400_500);

    // Low-memory phone (<= 3 GB RAM) gets tighter bounds
    const lowRam = computeOcrRenderScale(612, 792, true);
    expect(612 * lowRam).toBeLessThanOrEqual(1200.5);
    expect(792 * lowRam).toBeLessThanOrEqual(1700.5);
    expect(612 * lowRam * 792 * lowRam).toBeLessThanOrEqual(1_800_500);
  });

  it('extracts per-line text and confidence from Tesseract.js v6 blocks and flags unreadable/low-confidence lines', () => {
    const lines = extractOcrLinesFromResult(
      {
        text: 'fallback text',
        confidence: 92,
        blocks: [
          {
            paragraphs: [
              {
                lines: [
                  { text: '1. 0024100001 - José García-López\n', confidence: 94 },
                  { text: '2. 0024100002 - M@ya Sm!th', confidence: 52 },
                  { text: '3. 0024100003 - ???', confidence: 0 },
                ],
              },
            ],
          },
        ],
      },
      2,
    );

    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({ pageNumber: 2, confidence: 94 });
    expect(lines[1]).toMatchObject({ pageNumber: 2, confidence: 52 });
    expect(lines[2]).toMatchObject({ pageNumber: 2, confidence: 0 });

    const parsed = parseOcrLinesToRows(lines);
    expect(parsed.rows).toHaveLength(3);

    // Clean Unicode row keeps roll number paired with name and zero warnings
    expect(parsed.rows[0].rollNumber).toBe('0024100001');
    expect(parsed.rows[0].name).toBe('José García-López');
    expect(parsed.rows[0].flaggedReasons).toEqual([]);

    // Low-confidence row flagged
    expect(parsed.rows[1].flaggedReasons.some((r) => /low ocr confidence/i.test(r))).toBe(true);

    // 0%-confidence unreadable row flagged too
    expect(parsed.rows[2].flaggedReasons.some((r) => /unreadable|0%/i.test(r))).toBe(true);
  });

  it('bundles both SIMD and non-SIMD Tesseract .wasm.js cores plus worker and eng model locally', () => {
    const rootDir = path.resolve(__dirname, '..');
    const requiredFiles = [
      'public/pdf.worker.min.mjs',
      'public/tesseract/worker.min.js',
      'public/tesseract/core/tesseract-core-simd-lstm.wasm.js',
      'public/tesseract/core/tesseract-core-lstm.wasm.js',
      'public/tesseract/lang-data/eng.traineddata.gz',
    ];
    for (const rel of requiredFiles) {
      const full = path.join(rootDir, rel);
      expect(fs.existsSync(full), `Missing offline asset: ${rel}`).toBe(true);
      expect(fs.statSync(full).size).toBeGreaterThan(10_000);
    }
  });
});

describe('Android Back navigation stack', () => {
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
  });

  it('handles LIFO back handlers and returns false when nothing consumes Back', () => {
    const calls: string[] = [];
    const removeScreen = registerBackHandler(() => {
      calls.push('screen');
      return true;
    });
    const removeModal = registerBackHandler(() => {
      calls.push('modal');
      return true;
    });

    expect(dispatchBackNavigation()).toBe(true);
    expect(calls).toEqual(['modal']);
    removeModal();

    expect(dispatchBackNavigation()).toBe(true);
    expect(calls).toEqual(['modal', 'screen']);
    removeScreen();

    expect(dispatchBackNavigation()).toBe(false);
  });

  it('walks back through dialogs, import screen, class details, subject history, and attendance screens without exiting early', async () => {
    const math: ClassSubject = { id: 'subj_math', name: 'Math', createdAt: '2026-04-01T00:00:00Z' };
    const cls: ClassGroup = {
      id: 'cls_back',
      name: 'Back Test 10A',
      description: 'Room 1',
      archived: false,
      sortMode: 'original',
      subjects: [math],
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
    };
    const stu: Student = {
      id: 'bs1',
      classId: cls.id,
      name: 'Alex Rivera',
      rollNumber: '01',
      studentId: 'B1',
      orderIndex: 0,
      createdAt: '',
      updatedAt: '',
    };
    const mathSession = {
      ...setStudentMark(
        createAttendanceSession(cls, [stu], {
          subjectId: math.id,
          subject: 'Math',
          dateStr: '2026-04-02',
          timeStr: '09:00',
          notes: 'Algebra Back Check',
        }),
        'bs1',
        'present',
      ),
      status: 'confirmed' as const,
      confirmedAt: '2026-04-02T09:30:00Z',
    };

    await putClass(cls);
    await putStudentsBulk([stu]);
    await putSession(mathSession);

    const appMount = mount(<App />);
    mountedRoots.push(appMount);

    // Wait for IndexedDB load
    for (let i = 0; i < 20; i += 1) {
      if (appMount.container.textContent?.includes('Back Test 10A')) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
    }
    expect(appMount.container.textContent).toContain('Back Test 10A');

    // 1. Open Import modal ("New class") -> Back closes dialog and stays on Overview
    const newClassBtn = Array.from(appMount.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('New class'),
    )!;
    await act(async () => {
      newClassBtn.click();
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(appMount.container.querySelector('#roster-format-select')).not.toBeNull();
    act(() => {
      expect(dispatchBackNavigation()).toBe(true);
    });
    expect(appMount.container.querySelector('#roster-format-select')).toBeNull();
    expect(appMount.container.textContent).toContain('Choose a class to take attendance');

    // 2. Navigate Overview -> Classes -> Class Details (Subjects) -> Math History -> Session Detail
    const classesTab = Array.from(appMount.container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Classes',
    )!;
    act(() => {
      classesTab.click();
    });
    expect(appMount.container.textContent).toContain('Import roster');

    const classTitleBtn = appMount.container.querySelector('.class-card-title-btn') as HTMLButtonElement;
    act(() => {
      classTitleBtn.click();
    });
    expect(appMount.container.textContent).toContain('Add a subject');

    const viewHistoryBtn = Array.from(appMount.container.querySelectorAll('.subject-card-actions button')).find(
      (b) => b.textContent?.includes('View history'),
    ) as HTMLButtonElement;
    act(() => {
      viewHistoryBtn.click();
    });
    expect(appMount.container.textContent).toContain('Showing Math history only');
    expect(appMount.container.textContent).toContain('Algebra Back Check');

    const viewDetailsBtn = Array.from(appMount.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('View details'),
    )!;
    act(() => {
      viewDetailsBtn.click();
    });
    expect(appMount.container.textContent).toContain('Roster snapshot');

    // Walk back step by step preserving Math filter
    act(() => {
      expect(dispatchBackNavigation()).toBe(true);
    });
    expect(appMount.container.textContent).toContain('Showing Math history only');

    act(() => {
      expect(dispatchBackNavigation()).toBe(true);
    });
    expect(appMount.container.textContent).toContain('Add a subject');

    // 3. From Class Details -> Take attendance -> modal closes on Back, then active attendance returns on Back
    const startModalBtn = Array.from(appMount.container.querySelectorAll('.subject-card-actions button')).find(
      (b) => b.textContent?.includes('Take attendance'),
    ) as HTMLButtonElement;
    act(() => {
      startModalBtn.click();
    });
    expect(appMount.container.textContent).toContain('Ready to take attendance');

    // Back closes Start Attendance modal first
    act(() => {
      expect(dispatchBackNavigation()).toBe(true);
    });
    expect(appMount.container.textContent).not.toContain('Ready to take attendance');
    expect(appMount.container.textContent).toContain('Add a subject');

    // Start attendance again and actually enter Take Attendance screen
    act(() => {
      startModalBtn.click();
    });
    const confirmStartBtn = Array.from(appMount.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Start attendance'),
    )!;
    await act(async () => {
      confirmStartBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(appMount.container.textContent).toContain('Alex Rivera');

    // Open Details dialog inside Take Attendance -> Back closes Details dialog FIRST
    const detailsBtn = Array.from(appMount.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Details'),
    )!;
    act(() => {
      detailsBtn.click();
    });
    expect(appMount.container.textContent).toContain('Session details');
    act(() => {
      expect(dispatchBackNavigation()).toBe(true);
    });
    expect(appMount.container.textContent).not.toContain('Session details');
    expect(appMount.container.textContent).toContain('Alex Rivera');

    // Back from Take Attendance returns to Class Details (does not exit app)
    act(() => {
      expect(dispatchBackNavigation()).toBe(true);
    });
    expect(appMount.container.textContent).toContain('Add a subject');

    // Back from Class Details -> Classes -> Overview -> finally returns false (allow OS exit)
    act(() => {
      expect(dispatchBackNavigation()).toBe(true);
    });
    expect(appMount.container.textContent).toContain('Import roster');

    act(() => {
      expect(dispatchBackNavigation()).toBe(true);
    });
    expect(appMount.container.textContent).toContain('Choose a class to take attendance');

    act(() => {
      expect(dispatchBackNavigation()).toBe(false);
    });
  });
});
