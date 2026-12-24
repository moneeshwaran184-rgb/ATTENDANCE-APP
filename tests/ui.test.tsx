import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import * as XLSX from 'xlsx';
import { ExportAttendanceModal } from '../src/components/ExportAttendanceModal';
import { ImportWizardModal } from '../src/components/ImportWizardModal';
import { StartAttendanceModal } from '../src/components/StartAttendanceModal';
import { ClassesScreen } from '../src/screens/ClassesScreen';
import { ClassDetailScreen } from '../src/screens/ClassDetailScreen';
import { HomeScreen } from '../src/screens/HomeScreen';
import { HistoryScreen } from '../src/screens/HistoryScreen';
import { TakeAttendanceScreen } from '../src/screens/TakeAttendanceScreen';
import {
  UNASSIGNED_SUBJECT_ID,
  createAttendanceSession,
  getClassSubjects,
  setStudentMark,
} from '../src/lib/attendance';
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

describe('UI updates verification', () => {
  const mountedRoots: Array<{ container: HTMLDivElement; root: Root }> = [];

  afterEach(() => {
    while (mountedRoots.length > 0) {
      const { container, root } = mountedRoots.pop()!;
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('consolidates roster file formats into one dropdown with a single file picker area and CSV/DOCX support', () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const m = mount(
      <ImportWizardModal
        open={true}
        existingClass={null}
        existingStudents={[]}
        onClose={vi.fn()}
        onSaveRoster={onSave}
      />,
    );
    mountedRoots.push(m);

    const select = m.container.querySelector('#roster-format-select') as HTMLSelectElement | null;
    expect(select).not.toBeNull();
    const optionValues = Array.from(select!.options).map((o) => o.value);
    expect(optionValues).toContain('csv');
    expect(optionValues).toContain('excel');
    expect(optionValues).toContain('docx');
    expect(optionValues).toContain('txt');
    expect(optionValues).not.toContain('pdf');
    expect(m.container.textContent).not.toMatch(/PDF \/ Scanned/i);

    // Only one file selection card / input is rendered at a time, with no drag-and-drop prompt
    expect(m.container.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(m.container.querySelectorAll('.upload-picker-card')).toHaveLength(1);
    expect(m.container.textContent).not.toMatch(/drag and drop/i);

    const fileInput = m.container.querySelector('#roster-file-input') as HTMLInputElement;
    expect(fileInput.accept).toContain('.csv');
    expect(m.container.textContent).toContain('Choose CSV / TSV file');

    // Switching the dropdown to DOCX shows one clear DOCX upload area (no OCR)
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, 'docx');
      select!.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(m.container.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(m.container.querySelectorAll('.upload-picker-card')).toHaveLength(1);
    expect((m.container.querySelector('#roster-file-input') as HTMLInputElement).accept).toContain('.docx');
    expect(m.container.textContent).toContain('Choose Word (.docx) file');
    expect(m.container.textContent).toMatch(/structured document text/i);
    expect(m.container.textContent).toMatch(/no OCR/i);
  });

  it('removes the numbered student shortcut row while keeping roll number and attendance controls working', () => {
    const cls: ClassGroup = {
      id: 'cls_ui',
      name: 'Math Class',
      description: '',
      archived: false,
      sortMode: 'original',
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
    };
    const students: Student[] = [
      { id: 's1', classId: cls.id, name: 'Alex Rivera', rollNumber: '0024100101', studentId: 'A1', orderIndex: 0, createdAt: '', updatedAt: '' },
      { id: 's2', classId: cls.id, name: 'Maya Lin', rollNumber: '0024100102', studentId: 'A2', orderIndex: 1, createdAt: '', updatedAt: '' },
    ];
    const session = createAttendanceSession(cls, students, {
      subjectId: 'subj_math',
      subject: 'Math',
      dateStr: '2026-04-02',
      timeStr: '09:00',
    });

    const onUpdate = vi.fn();
    const onReview = vi.fn();
    const m = mount(
      <TakeAttendanceScreen
        session={session}
        onUpdateSession={onUpdate}
        onDiscardSession={vi.fn()}
        onProceedToReview={onReview}
      />,
    );
    mountedRoots.push(m);

    // Numbered shortcut row is completely gone
    expect(m.container.querySelector('.jump-strip')).toBeNull();
    expect(m.container.querySelectorAll('.jump-dot')).toHaveLength(0);

    // Student name, actual roll number, progress, and buttons remain intact
    expect(m.container.textContent).toContain('Alex Rivera');
    expect(m.container.textContent).toContain('Roll #0024100101');
    expect(m.container.textContent).toContain('1 of 2');
    expect(m.container.textContent).toContain('Present');
    expect(m.container.textContent).toContain('Absent');
    expect(m.container.textContent).toContain('Back');
    expect(m.container.textContent).toContain('Next');
    expect(m.container.textContent).toContain('Finish (2 left)');

    // Mark first student Present -> advances to second student
    const presentBtn = m.container.querySelector('.decision-btn.present') as HTMLButtonElement;
    act(() => {
      presentBtn.click();
    });
    expect(m.container.textContent).toContain('Maya Lin');
    expect(m.container.textContent).toContain('Roll #0024100102');
    expect(m.container.textContent).toContain('1 Present');
    expect(m.container.textContent).toContain('Finish (1 left)');

    // Back returns to Alex Rivera
    const backBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Back'),
    )!;
    act(() => {
      backBtn.click();
    });
    expect(m.container.textContent).toContain('Alex Rivera');

    // Next goes forward to Maya Lin
    const nextBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Next'),
    )!;
    act(() => {
      nextBtn.click();
    });
    expect(m.container.textContent).toContain('Maya Lin');

    // Marking last student Absent proceeds to review with both marks recorded
    const absentBtn = m.container.querySelector('.decision-btn.absent') as HTMLButtonElement;
    act(() => {
      absentBtn.click();
    });
    expect(onReview).toHaveBeenCalledTimes(1);
    const passed = onReview.mock.calls[0][0];
    expect(passed.marks.s1).toBe('present');
    expect(passed.marks.s2).toBe('absent');
  });

  it('imports a CSV file and a DOCX file through the unified format dropdown into the review step', async () => {
    const csvMount = mount(
      <ImportWizardModal
        open={true}
        existingClass={null}
        existingStudents={[]}
        onClose={vi.fn()}
        onSaveRoster={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    mountedRoots.push(csvMount);

    const csvFile = new File(
      ['Roll Number,Student Name\n01,Alex Rivera\n02,Maya Lin'],
      'roster.csv',
      { type: 'text/csv' },
    );
    const csvInput = csvMount.container.querySelector('#roster-file-input') as HTMLInputElement;
    Object.defineProperty(csvInput, 'files', { value: [csvFile], configurable: true });
    await act(async () => {
      csvInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 40));
    });

    expect(csvMount.container.textContent).toContain('2 ready to save');
    expect(
      Array.from(csvMount.container.querySelectorAll('input[type="text"]')).map((i) => (i as HTMLInputElement).value),
    ).toEqual(expect.arrayContaining(['Alex Rivera', 'Maya Lin']));

    // Now test DOCX via the unified dropdown (structured text, no OCR)
    const docxMount = mount(
      <ImportWizardModal
        open={true}
        existingClass={null}
        existingStudents={[]}
        onClose={vi.fn()}
        onSaveRoster={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    mountedRoots.push(docxMount);

    const select = docxMount.container.querySelector('#roster-format-select') as HTMLSelectElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, 'docx');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ children: [new TextRun('1. 001001 - Jordan Lee')] }),
            new Paragraph({ children: [new TextRun('2. 001002 - Priya Nair')] }),
          ],
        },
      ],
    });
    const docxBytes = await Packer.toBuffer(doc);
    const docxArrayBuffer = docxBytes.buffer.slice(
      docxBytes.byteOffset,
      docxBytes.byteOffset + docxBytes.byteLength,
    ) as ArrayBuffer;
    const docxFile = new File([docxArrayBuffer], 'roster.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    const docxInput = docxMount.container.querySelector('#roster-file-input') as HTMLInputElement;
    Object.defineProperty(docxInput, 'files', { value: [docxFile], configurable: true });

    await act(async () => {
      docxInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Wait for local mammoth dynamic import & DOCX parsing to finish
    for (let i = 0; i < 40; i += 1) {
      if (docxMount.container.textContent?.includes('2 ready to save')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
    }

    expect(docxMount.container.textContent).toContain('2 ready to save');
    expect(docxMount.container.textContent).not.toContain('Processing PDF locally');
    expect(
      Array.from(docxMount.container.querySelectorAll('input[type="text"]')).map((i) => (i as HTMLInputElement).value),
    ).toEqual(expect.arrayContaining(['Jordan Lee', 'Priya Nair', '001001', '001002']));
  });

  it('rejects PDF files if chosen directly through the file picker', async () => {
    const m = mount(
      <ImportWizardModal
        open={true}
        existingClass={null}
        existingStudents={[]}
        onClose={vi.fn()}
        onSaveRoster={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    mountedRoots.push(m);

    const pdfFile = new File(['%PDF-1.4 fake'], 'roster.pdf', { type: 'application/pdf' });
    const fileInput = m.container.querySelector('#roster-file-input') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [pdfFile], configurable: true });
    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(m.container.textContent).toMatch(/PDF roster import is no longer supported/i);
    expect(m.container.textContent).not.toContain('ready to save');
  });

  it('lets StartAttendanceModal choose existing subjects or create one without duplicating the roster', async () => {
    const math: ClassSubject = { id: 'subj_math', name: 'Math', createdAt: '2026-04-01T00:00:00Z' };
    const english: ClassSubject = { id: 'subj_eng', name: 'English', createdAt: '2026-04-01T00:00:00Z' };
    const cls: ClassGroup = {
      id: 'cls_sub',
      name: 'Class 9A',
      description: '',
      archived: false,
      sortMode: 'original',
      subjects: [math, english],
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
    };

    const onStart = vi.fn();
    const onCreateSubject = vi.fn().mockResolvedValue({ id: 'subj_sci', name: 'Science', createdAt: '' });
    const subjects = getClassSubjects(cls, []);
    const m = mount(
      <StartAttendanceModal
        open={true}
        cls={cls}
        studentCount={25}
        subjects={subjects}
        defaultSubjectId={math.id}
        onClose={vi.fn()}
        onCreateSubject={onCreateSubject}
        onStart={onStart}
      />,
    );
    mountedRoots.push(m);

    const select = m.container.querySelector('#start-subject-select') as HTMLSelectElement;
    expect(select.value).toBe(math.id);
    expect(Array.from(select.options).map((o) => o.textContent)).not.toContain('No subject (General)');

    // Switch to English without typing
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, english.id);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const startBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Start attendance'),
    )!;
    await act(async () => {
      startBtn.click();
    });

    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: english.id, subject: 'English' }),
    );

    // Create a brand-new subject ("Science") inline and start with it
    const newBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('New subject'),
    )!;
    act(() => {
      newBtn.click();
    });
    const input = m.container.querySelector('input[aria-label="New subject name"]') as HTMLInputElement;
    // Entering a blank new subject when starting is blocked with an inline error
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, '   ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      startBtn.click();
    });
    expect(m.container.textContent).toMatch(/enter a subject name/i);
    expect(onCreateSubject).not.toHaveBeenCalled();

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Science');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      startBtn.click();
    });
    expect(onCreateSubject).toHaveBeenCalledWith(cls.id, 'Science');
    expect(onStart).toHaveBeenLastCalledWith(
      expect.objectContaining({ subjectId: 'subj_sci', subject: 'Science' }),
    );
  });

  it('lets the user select or create a subject inside Details while taking attendance', async () => {
    const math: ClassSubject = { id: 'subj_math', name: 'Math', createdAt: '2026-04-01T00:00:00Z' };
    const cls: ClassGroup = {
      id: 'cls_take_sub',
      name: 'Class 9B',
      description: '',
      archived: false,
      sortMode: 'original',
      subjects: [math],
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
    };
    const students: Student[] = [
      { id: 't1', classId: cls.id, name: 'Alex Rivera', rollNumber: '01', studentId: 'T1', orderIndex: 0, createdAt: '', updatedAt: '' },
    ];
    const session = createAttendanceSession(cls, students, {
      subjectId: math.id,
      subject: math.name,
      dateStr: '2026-04-02',
      timeStr: '09:00',
    });
    const onCreateSubject = vi.fn().mockResolvedValue({ id: 'subj_hist', name: 'History', createdAt: '' });
    const onUpdate = vi.fn();

    const m = mount(
      <TakeAttendanceScreen
        session={session}
        classSubjects={getClassSubjects(cls, [session])}
        onCreateSubject={onCreateSubject}
        onUpdateSession={onUpdate}
        onDiscardSession={vi.fn()}
        onProceedToReview={vi.fn()}
      />,
    );
    mountedRoots.push(m);

    const detailsBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Details'),
    )!;
    act(() => {
      detailsBtn.click();
    });

    const select = m.container.querySelector('#take-details-subject') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).not.toContain('No subject (General)');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, '__create_subject__');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Empty new subject name shows inline validation instead of silently clearing Math
    const saveBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Save details'),
    )!;
    await act(async () => {
      saveBtn.click();
    });
    expect(m.container.textContent).toContain('Please enter a subject name');
    expect(onUpdate).not.toHaveBeenCalled();

    // Entering a valid subject name creates it and updates the active session
    const input = m.container.querySelector('input[aria-label="New subject name"]') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'History');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      saveBtn.click();
    });
    expect(onCreateSubject).toHaveBeenCalledWith(cls.id, 'History');
    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: 'subj_hist', subject: 'History' }),
    );
    expect(m.container.textContent).toContain('History');
  });

  it('shows only the selected subject history in HistoryScreen', () => {
    const math: ClassSubject = { id: 'subj_math', name: 'Math', createdAt: '2026-04-01T00:00:00Z' };
    const english: ClassSubject = { id: 'subj_eng', name: 'English', createdAt: '2026-04-01T00:00:00Z' };
    const cls: ClassGroup = {
      id: 'cls_hist',
      name: 'Room 101',
      description: '',
      archived: false,
      sortMode: 'original',
      subjects: [math, english],
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
    };
    const stu: Student = {
      id: 'hs1', classId: cls.id, name: 'Alex Rivera', rollNumber: '01', studentId: 'R1', orderIndex: 0, createdAt: '', updatedAt: '',
    };
    const mathSession = {
      ...setStudentMark(
        createAttendanceSession(cls, [stu], { subjectId: math.id, subject: 'Math', dateStr: '2026-04-02', timeStr: '09:00', notes: 'Algebra quiz' }),
        'hs1',
        'present',
      ),
      status: 'confirmed' as const,
      confirmedAt: '2026-04-02T09:30:00Z',
    };
    const engSession = {
      ...setStudentMark(
        createAttendanceSession(cls, [stu], { subjectId: english.id, subject: 'English', dateStr: '2026-04-03', timeStr: '10:00', notes: 'Essay reading' }),
        'hs1',
        'absent',
      ),
      status: 'confirmed' as const,
      confirmedAt: '2026-04-03T10:30:00Z',
    };
    const blankSession = {
      ...setStudentMark(
        createAttendanceSession(cls, [stu], { subject: '', dateStr: '2026-04-01', timeStr: '08:00', notes: 'Legacy morning roll' }),
        'hs1',
        'present',
      ),
      status: 'confirmed' as const,
      confirmedAt: '2026-04-01T08:30:00Z',
    };
    const sessions = [mathSession, engSession, blankSession];

    const mathView = mount(
      <HistoryScreen
        classes={[cls]}
        sessions={sessions}
        classFilter={cls.id}
        subjectFilter={math.id}
        onChangeClassFilter={vi.fn()}
        onChangeSubjectFilter={vi.fn()}
        onOpenSession={vi.fn()}
        onDeleteSession={vi.fn().mockResolvedValue(undefined)}
        onExportBackup={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    mountedRoots.push(mathView);
    expect(mathView.container.textContent).toContain('Algebra quiz');
    expect(mathView.container.textContent).not.toContain('Essay reading');
    expect(mathView.container.textContent).not.toContain('Legacy morning roll');

    const engView = mount(
      <HistoryScreen
        classes={[cls]}
        sessions={sessions}
        classFilter={cls.id}
        subjectFilter={english.id}
        onChangeClassFilter={vi.fn()}
        onChangeSubjectFilter={vi.fn()}
        onOpenSession={vi.fn()}
        onDeleteSession={vi.fn().mockResolvedValue(undefined)}
        onExportBackup={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    mountedRoots.push(engView);
    expect(engView.container.textContent).toContain('Essay reading');
    expect(engView.container.textContent).not.toContain('Algebra quiz');
    expect(engView.container.textContent).not.toContain('Legacy morning roll');

    const unassignedView = mount(
      <HistoryScreen
        classes={[cls]}
        sessions={sessions}
        classFilter={cls.id}
        subjectFilter={UNASSIGNED_SUBJECT_ID}
        onChangeClassFilter={vi.fn()}
        onChangeSubjectFilter={vi.fn()}
        onOpenSession={vi.fn()}
        onDeleteSession={vi.fn().mockResolvedValue(undefined)}
        onExportBackup={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    mountedRoots.push(unassignedView);
    expect(unassignedView.container.textContent).toContain('Legacy morning roll');
    expect(unassignedView.container.textContent).not.toContain('Algebra quiz');
    expect(unassignedView.container.textContent).not.toContain('Essay reading');
  });

  it('removes combined session count from Classes cards while keeping Overview total and showing subjects separately when opening a class', () => {
    const math: ClassSubject = { id: 'subj_math', name: 'Math', createdAt: '2026-04-01T00:00:00Z' };
    const english: ClassSubject = { id: 'subj_eng', name: 'English', createdAt: '2026-04-01T00:00:00Z' };
    const cls: ClassGroup = {
      id: 'cls_it1',
      name: 'IT batch 1',
      description: 'Room 101',
      archived: false,
      sortMode: 'original',
      subjects: [math, english],
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
    };
    const stu: Student = {
      id: 'it_s1', classId: cls.id, name: 'Alex Rivera', rollNumber: '01', studentId: 'IT1', orderIndex: 0, createdAt: '', updatedAt: '',
    };
    const sessions = [
      {
        ...setStudentMark(
          createAttendanceSession(cls, [stu], { subjectId: math.id, subject: 'Math', dateStr: '2026-04-02', timeStr: '09:00' }),
          'it_s1',
          'present',
        ),
        status: 'confirmed' as const,
        confirmedAt: '2026-04-02T09:30:00Z',
      },
      {
        ...setStudentMark(
          createAttendanceSession(cls, [stu], { subjectId: english.id, subject: 'English', dateStr: '2026-04-03', timeStr: '10:00' }),
          'it_s1',
          'absent',
        ),
        status: 'confirmed' as const,
        confirmedAt: '2026-04-03T10:30:00Z',
      },
    ];

    // Overview continues showing combined total, omits direct Take attendance on class cards, and card tap opens Subjects
    const onOverviewOpenClass = vi.fn();
    const overviewMount = mount(
      <HomeScreen
        classes={[cls]}
        students={[stu]}
        sessions={sessions}
        activeDraftSession={null}
        onRequestTakeAttendance={vi.fn()}
        onContinueActiveSession={vi.fn()}
        onRequestDiscardActiveSession={vi.fn()}
        onOpenClass={onOverviewOpenClass}
        onOpenImportIntoClass={vi.fn()}
        onDeleteClass={vi.fn().mockResolvedValue(undefined)}
        onExportBackup={vi.fn().mockResolvedValue(undefined)}
        onOpenImport={vi.fn()}
        onGoToClasses={vi.fn()}
      />,
    );
    mountedRoots.push(overviewMount);
    expect(overviewMount.container.textContent).toContain('2 attendance sessions');
    const overviewClassCard = overviewMount.container.querySelector('.class-card') as HTMLElement;
    expect(overviewClassCard).not.toBeNull();
    expect(overviewClassCard.textContent).not.toContain('Take attendance');
    const overviewTitleBtn = overviewClassCard.querySelector('.class-card-title-btn') as HTMLButtonElement;
    act(() => {
      overviewTitleBtn.click();
    });
    expect(onOverviewOpenClass).toHaveBeenCalledTimes(1);
    expect(onOverviewOpenClass).toHaveBeenCalledWith(cls.id, false);

    // Classes list omits combined session count ("2 confirmed sessions"), direct "Take attendance", and "Open roster" buttons
    const onOpenClass = vi.fn();
    const onOpenImportIntoClass = vi.fn();
    const classesMount = mount(
      <ClassesScreen
        classes={[cls]}
        students={[stu]}
        sessions={sessions}
        onOpenClass={onOpenClass}
        onOpenImport={vi.fn()}
        onOpenImportIntoClass={onOpenImportIntoClass}
        onCreateManualClass={vi.fn().mockResolvedValue(undefined)}
        onRenameClass={vi.fn().mockResolvedValue(undefined)}
        onArchiveClass={vi.fn().mockResolvedValue(undefined)}
        onDeleteClass={vi.fn().mockResolvedValue(undefined)}
        onExportBackup={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    mountedRoots.push(classesMount);
    expect(classesMount.container.textContent).toContain('1 student');
    expect(classesMount.container.textContent).not.toMatch(/confirmed session/i);
    expect(classesMount.container.textContent).not.toContain('Open roster');
    expect(classesMount.container.textContent).not.toContain('Take attendance');

    // Tapping class name or card opens the class detail view (Subjects tab)
    const classTitleBtn = classesMount.container.querySelector('.class-card-title-btn') as HTMLButtonElement;
    act(() => {
      classTitleBtn.click();
    });
    expect(onOpenClass).toHaveBeenCalledTimes(1);
    expect(onOpenClass).toHaveBeenCalledWith(cls.id, false);

    // Tapping action buttons runs the action without also opening the class detail view
    onOpenClass.mockClear();
    const addStuBtn = Array.from(classesMount.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add students'),
    )!;
    act(() => {
      addStuBtn.click();
    });
    expect(onOpenImportIntoClass).toHaveBeenCalledWith(cls);
    expect(onOpenClass).not.toHaveBeenCalled();

    // Tapping Remove students calls onOpenClass(id, true) once (not twice via card click)
    const removeBtn = Array.from(classesMount.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Remove students'),
    )!;
    act(() => {
      removeBtn.click();
    });
    expect(onOpenClass).toHaveBeenCalledTimes(1);
    expect(onOpenClass).toHaveBeenCalledWith(cls.id, true);

    // Opening the class lands directly on Subjects using full-width mobile subject cards
    const onOpenSubjectHistory = vi.fn();
    const detailMount = mount(
      <ClassDetailScreen
        cls={cls}
        students={[stu]}
        sessions={sessions}
        initialRemoveMode={false}
        onBack={vi.fn()}
        onTakeAttendance={vi.fn()}
        onOpenSubjectHistory={onOpenSubjectHistory}
        onCreateSubject={vi.fn().mockResolvedValue(math)}
        onOpenImportIntoClass={vi.fn()}
        onChangeSortMode={vi.fn()}
        onSaveStudent={vi.fn().mockResolvedValue(undefined)}
        onRemoveStudent={vi.fn().mockResolvedValue(undefined)}
        onRemoveStudentsBulk={vi.fn().mockResolvedValue(undefined)}
        onReorderStudents={vi.fn().mockResolvedValue(undefined)}
        onArchiveClass={vi.fn().mockResolvedValue(undefined)}
        onRenameClass={vi.fn().mockResolvedValue(undefined)}
        onDeleteClass={vi.fn().mockResolvedValue(undefined)}
        onExportBackup={vi.fn().mockResolvedValue(undefined)}
        onNotify={vi.fn()}
      />,
    );
    mountedRoots.push(detailMount);
    expect(detailMount.container.querySelectorAll('.subject-card')).toHaveLength(2);
    expect(detailMount.container.querySelectorAll('.subject-card-actions')).toHaveLength(2);
    expect(detailMount.container.textContent).toContain('Math');
    expect(detailMount.container.textContent).toContain('English');
    expect(detailMount.container.textContent).toContain('1 attendance session');
    expect(detailMount.container.textContent).not.toContain('2 attendance sessions');

    const historyButtons = Array.from(detailMount.container.querySelectorAll('.subject-card-actions button')).filter(
      (b) => b.textContent?.includes('View history'),
    );
    expect(historyButtons).toHaveLength(2);
    act(() => {
      (historyButtons[0] as HTMLButtonElement).click();
      (historyButtons[1] as HTMLButtonElement).click();
    });
    expect(onOpenSubjectHistory).toHaveBeenNthCalledWith(1, cls.id, math.id);
    expect(onOpenSubjectHistory).toHaveBeenNthCalledWith(2, cls.id, english.id);
  });

  it('renders all 40 XLSX preview rows without nested vertical scroll trap, supports editing the last row, filtering, and saving', async () => {
    const wb = XLSX.utils.book_new();
    const aoa: string[][] = [['Roll Number', 'Name']];
    for (let i = 1; i <= 40; i += 1) {
      const letterA = String.fromCharCode(65 + Math.floor((i - 1) / 5));
      const letterB = String.fromCharCode(97 + ((i - 1) % 26));
      const name =
        i === 40
          ? 'Venkatakrishnan Balasubramanian Nair'
          : `Aarav ${letterA}${letterB} Sharma`;
      aoa.push([`2026115${String(i).padStart(3, '0')}`, name]);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, 'Roster');
    const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const onSave = vi.fn().mockResolvedValue(undefined);
    const m = mount(
      <ImportWizardModal
        open={true}
        existingClass={null}
        existingStudents={[]}
        onClose={vi.fn()}
        onSaveRoster={onSave}
      />,
    );
    mountedRoots.push(m);

    // Enter class name so Save roster (40) succeeds
    const classNameInput = m.container.querySelector(
      'input[placeholder*="CS 101"]',
    ) as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(classNameInput, 'Excel 40 Test');
      classNameInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Switch dropdown to Excel and load 40-student XLSX file
    const formatSelect = m.container.querySelector('#roster-format-select') as HTMLSelectElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(formatSelect, 'excel');
      formatSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const xlsxFile = new File([xlsxBytes], 'batch40.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const fileInput = m.container.querySelector('#roster-file-input') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [xlsxFile], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    for (let i = 0; i < 40; i += 1) {
      if (m.container.textContent?.includes('40 ready to save')) break;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
    }

    expect(m.container.textContent).toContain('40 ready to save');
    expect(m.container.textContent).toContain('All rows (40)');
    expect(m.container.textContent).toContain('Issues & duplicates (0)');

    // Preview wrapper must NOT use a nested fixed maxHeight/overflowY scroll box
    const wrap = m.container.querySelector('.import-preview-table-wrap') as HTMLElement | null;
    expect(wrap).not.toBeNull();
    expect(wrap!.style.maxHeight).toBe('');
    expect(wrap!.style.overflowY).toBe('');

    // All 40 student rows are actually rendered in the DOM
    const bodyRows = m.container.querySelectorAll('.import-preview-table tbody tr');
    expect(bodyRows).toHaveLength(40);

    // Long name on row 40 has a wrapped readable copy without horizontal clipping
    expect(bodyRows[39].querySelector('.import-full-name-wrap')?.textContent).toBe(
      'Venkatakrishnan Balasubramanian Nair',
    );

    // Edit the last row (row #40)
    const lastNameInput = m.container.querySelector(
      'input[aria-label="Student 40 name"]',
    ) as HTMLInputElement;
    expect(lastNameInput.value).toBe('Venkatakrishnan Balasubramanian Nair');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(lastNameInput, 'Venkatakrishnan B. Nair');
      lastNameInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Filter controls still work
    const issuesBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Issues & duplicates'),
    )!;
    act(() => {
      issuesBtn.click();
    });
    expect(m.container.textContent).toContain('No rows match this filter.');

    const allBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('All rows (40)'),
    )!;
    act(() => {
      allBtn.click();
    });
    expect(m.container.querySelectorAll('.import-preview-table tbody tr')).toHaveLength(40);

    // Save roster (40) sends all 40 students including the edited row #40
    const saveBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Save roster (40)'),
    )!;
    await act(async () => {
      saveBtn.click();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0];
    expect(saved.students).toHaveLength(40);
    expect(saved.students[39]).toEqual({
      name: 'Venkatakrishnan B. Nair',
      rollNumber: '2026115040',
      studentId: '',
    });
  });

  it('renames Skip export to Cancel export, closes without creating a file, and keeps all export options and download button working', () => {
    const cls: ClassGroup = {
      id: 'cls_exp_ui',
      name: 'CS 101',
      description: '',
      archived: false,
      sortMode: 'original',
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
    };
    const stu: Student = {
      id: 'es1',
      classId: cls.id,
      name: 'Alex Rivera',
      rollNumber: '01',
      studentId: 'CS01',
      orderIndex: 0,
      createdAt: '',
      updatedAt: '',
    };
    const session = {
      ...setStudentMark(
        createAttendanceSession(cls, [stu], {
          subjectId: 'subj_math',
          subject: 'Math',
          dateStr: '2026-04-02',
          timeStr: '09:00',
        }),
        'es1',
        'present',
      ),
      status: 'confirmed' as const,
      confirmedAt: '2026-04-02T09:30:00Z',
    };
    const snapshotBefore = JSON.stringify(session);
    const onClose = vi.fn();
    const onExported = vi.fn();
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click');

    const m = mount(
      <ExportAttendanceModal
        open={true}
        session={session}
        onClose={onClose}
        onExported={onExported}
      />,
    );
    mountedRoots.push(m);

    expect(m.container.textContent).not.toContain('Skip export');
    const cancelBtn = Array.from(m.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cancel export'),
    ) as HTMLButtonElement | undefined;
    expect(cancelBtn).toBeDefined();

    // All 5 export format radio buttons remain available and switch the Download label
    const radios = m.container.querySelectorAll('button[role="radio"]');
    expect(radios).toHaveLength(5);
    expect(m.container.textContent).toContain('Download PDF');
    act(() => {
      (radios[4] as HTMLButtonElement).click();
    });
    expect(m.container.textContent).toContain('Download Plain text');

    // Clicking Cancel export closes the dialog without exporting or mutating the session
    act(() => {
      cancelBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onExported).not.toHaveBeenCalled();
    expect(anchorClickSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(session)).toBe(snapshotBefore);
    anchorClickSpy.mockRestore();
  });
});
