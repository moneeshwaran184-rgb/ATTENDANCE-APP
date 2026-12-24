import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Merge,
  Plus,
  ShieldCheck,
  Split,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ClassGroup,
  ColumnMapping,
  ImportRow,
  ParsedTableResult,
  Student,
} from '../types';
import {
  annotateDuplicates,
  mapTableToImportRows,
  parseCsvToTable,
  parsePlainTextRoster,
  suggestClassNameFromFilename,
} from '../lib/importer';
import {
  matrixToParsedTable,
  parseDocxArrayBuffer,
  parseExcelArrayBuffer,
  type ExcelImportResult,
} from '../lib/officeImport';
import { createId } from '../lib/id';
import { useBackHandler } from '../lib/backNavigation';

type SourceKind = 'csv' | 'excel' | 'docx' | 'txt' | 'paste' | 'type';

interface ImportProgressState {
  message: string;
  percent: number;
}

interface FileFormatConfig {
  label: string;
  accept: string;
  buttonLabel: string;
  heading: string;
  description: string;
  icon: 'spreadsheet' | 'doc';
}

const FILE_FORMAT_CONFIG: Record<Exclude<SourceKind, 'paste' | 'type'>, FileFormatConfig> = {
  csv: {
    label: 'CSV / TSV (.csv, .tsv)',
    accept: '.csv,.tsv,text/csv,text/comma-separated-values,text/tab-separated-values,text/plain',
    buttonLabel: 'Choose CSV / TSV file',
    heading: 'Select a CSV or TSV file',
    description:
      'Auto-detects headings, removes blank rows, and lets you map Student Name, Roll Number, and Student ID columns.',
    icon: 'spreadsheet',
  },
  excel: {
    label: 'Excel / OpenDocument (.xlsx, .xls, .ods)',
    accept:
      '.xlsx,.xls,.ods,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.oasis.opendocument.spreadsheet',
    buttonLabel: 'Choose spreadsheet file',
    heading: 'Select an Excel or ODS file',
    description:
      'Supports multi-sheet workbooks and columns like Student Name, Roll Number, Register Number, and Student ID.',
    icon: 'spreadsheet',
  },
  docx: {
    label: 'Word document (.docx)',
    accept:
      '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buttonLabel: 'Choose Word (.docx) file',
    heading: 'Select a Word (.docx) file',
    description:
      'Parsed locally as structured document text or tables (no OCR). Supports tables, numbered/bulleted lists, and "roll, name" lines.',
    icon: 'doc',
  },
  txt: {
    label: 'Plain text (.txt)',
    accept: '.txt,text/plain',
    buttonLabel: 'Choose text (.txt) file',
    heading: 'Select a plain text (.txt) file',
    description:
      'Supports numbered or bulleted lists, one name per line, tab-separated rows, or "roll, name".',
    icon: 'doc',
  },
};

interface TypedStudentEntry {
  tempId: string;
  name: string;
  rollNumber: string;
  studentId: string;
}

interface ImportWizardModalProps {
  open: boolean;
  existingClass?: ClassGroup | null;
  existingStudents?: Student[];
  onClose: () => void;
  onSaveRoster: (params: {
    targetClassId: string | null;
    className: string;
    description: string;
    students: Array<{ name: string; rollNumber: string; studentId: string }>;
  }) => Promise<void>;
}

export const ImportWizardModal: React.FC<ImportWizardModalProps> = ({
  open,
  existingClass,
  existingStudents = [],
  onClose,
  onSaveRoster,
}) => {
  const [sourceKind, setSourceKind] = useState<SourceKind>('csv');
  const [step, setStep] = useState<'source' | 'processing' | 'review'>('source');

  const [className, setClassName] = useState(existingClass?.name ?? '');
  const [classDescription, setClassDescription] = useState(existingClass?.description ?? '');

  const [manualText, setManualText] = useState('');
  const [typedEntries, setTypedEntries] = useState<TypedStudentEntry[]>([
    { tempId: createId('typ'), name: '', rollNumber: '', studentId: '' },
    { tempId: createId('typ'), name: '', rollNumber: '', studentId: '' },
    { tempId: createId('typ'), name: '', rollNumber: '', studentId: '' },
  ]);

  const [excelState, setExcelState] = useState<ExcelImportResult | null>(null);
  const [tableData, setTableData] = useState<ParsedTableResult | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({
    nameCol: 0,
    rollCol: null,
    idCol: null,
    hasHeader: true,
  });

  const [rows, setRows] = useState<ImportRow[]>([]);
  const [statsMeta, setStatsMeta] = useState<{
    sourceLabel: string;
    blankRowsRemoved: number;
    headingsDetected: number;
    warnings: string[];
  }>({
    sourceLabel: '',
    blankRowsRemoved: 0,
    headingsDetected: 0,
    warnings: [],
  });

  const [progress, setProgress] = useState<ImportProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [saving, setSaving] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useBackHandler(open, () => {
    if (step === 'processing') {
      abortRef.current?.abort();
      return true;
    }
    if (step === 'review') {
      abortRef.current?.abort();
      setError(null);
      setProgress(null);
      setExcelState(null);
      setStep('source');
      return true;
    }
    abortRef.current?.abort();
    onClose();
    return true;
  });

  const reannotated = useMemo(() => {
    const existingSlim = existingStudents.map((s) => ({
      id: s.id,
      name: s.name,
      studentId: s.studentId,
    }));
    return annotateDuplicates(rows, existingSlim);
  }, [rows, existingStudents]);

  const counts = useMemo(() => {
    const included = reannotated.filter((r) => !r.excluded && r.name.trim().length > 0 && r.duplicateDecision !== 'skip');
    const duplicates = reannotated.filter((r) => !r.excluded && Boolean(r.duplicateType));
    const needsReview = reannotated.filter(
      (r) => !r.excluded && (r.flaggedReasons.length > 0 || !r.name.trim()),
    );
    const excludedCount = reannotated.filter((r) => r.excluded || r.duplicateDecision === 'skip').length;
    return { included: included.length, duplicates: duplicates.length, needsReview: needsReview.length, excludedCount };
  }, [reannotated]);

  if (!open) return null;

  const resetToSource = () => {
    abortRef.current?.abort();
    setError(null);
    setProgress(null);
    setExcelState(null);
    setStep('source');
  };

  const handleSwitchExcelSheet = (sheetName: string) => {
    if (!excelState) return;
    const matrix = excelState.sheetMatrices[sheetName] ?? [];
    const table = matrixToParsedTable(matrix, 'sheet', []);
    setExcelState({ ...excelState, selectedSheet: sheetName, table });
    setTableData(table);
    applyTableMapping(table, table.detectedMapping);
    setStatsMeta((prev) => ({
      ...prev,
      blankRowsRemoved: table.blankRowsRemoved,
      warnings: table.warnings,
    }));
  };

  const handleClose = () => {
    abortRef.current?.abort();
    onClose();
  };

  const applyTableMapping = (table: ParsedTableResult, nextMapping: ColumnMapping) => {
    setMapping(nextMapping);
    const mapped = mapTableToImportRows(table, nextMapping);
    setRows(mapped);
  };

  const handleFileChosen = async (file: File) => {
    setError(null);
    setExcelState(null);
    const lowerName = file.name.toLowerCase();

    if (!existingClass && !className.trim()) {
      setClassName(suggestClassNameFromFilename(file.name));
    }

    try {
      // Legacy binary .doc check
      if (lowerName.endsWith('.doc') && !lowerName.endsWith('.docx')) {
        setError(
          'Legacy binary .doc files are not supported directly in the browser. Please re-save the document as .docx or .csv and try again.',
        );
        return;
      }

      // Block PDF roster imports through all file-selection entry points
      if (lowerName.endsWith('.pdf') || file.type === 'application/pdf') {
        setError(
          'PDF roster import is no longer supported. Please use a CSV, Excel (.xlsx, .xls, .ods), Word (.docx), plain text (.txt) file, or enter names manually.',
        );
        return;
      }

      // Excel / OpenDocument spreadsheets (.xlsx, .xls, .ods)
      if (
        lowerName.endsWith('.xlsx') ||
        lowerName.endsWith('.xls') ||
        lowerName.endsWith('.ods')
      ) {
        setSourceKind('excel');
        setStep('processing');
        setProgress({
          message: 'Reading spreadsheet locally on your device…',
          percent: 35,
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const buffer = await file.arrayBuffer();
        const excel = await parseExcelArrayBuffer(buffer);
        setExcelState(excel);
        setTableData(excel.table);
        applyTableMapping(excel.table, excel.table.detectedMapping);
        setStatsMeta({
          sourceLabel: file.name,
          blankRowsRemoved: excel.table.blankRowsRemoved,
          headingsDetected: 0,
          warnings: excel.table.warnings,
        });
        setStep('review');
        return;
      }

      // Word .docx documents (tables OR paragraphs/lists)
      if (lowerName.endsWith('.docx')) {
        setSourceKind('docx');
        setStep('processing');
        setProgress({
          message: 'Reading Word document locally on your device…',
          percent: 35,
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const buffer = await file.arrayBuffer();
        const docx = await parseDocxArrayBuffer(buffer);
        if (docx.mode === 'table' && docx.table) {
          setTableData(docx.table);
          applyTableMapping(docx.table, docx.table.detectedMapping);
          setStatsMeta({
            sourceLabel: file.name,
            blankRowsRemoved: docx.blankRowsRemoved,
            headingsDetected: 0,
            warnings: docx.warnings,
          });
        } else {
          setTableData(null);
          setRows(docx.textRows ?? []);
          setStatsMeta({
            sourceLabel: file.name,
            blankRowsRemoved: docx.blankRowsRemoved,
            headingsDetected: docx.headingsDetected,
            warnings: docx.warnings,
          });
        }
        setStep('review');
        return;
      }

      const rawText = await file.text();
      if (!rawText.trim()) {
        setError('This file is empty. Please pick a file containing student names.');
        return;
      }

      if (
        sourceKind === 'csv' ||
        sourceKind === 'excel' ||
        lowerName.endsWith('.csv') ||
        lowerName.endsWith('.tsv')
      ) {
        setSourceKind('csv');
        const parsed = parseCsvToTable(rawText);
        setTableData(parsed);
        applyTableMapping(parsed, parsed.detectedMapping);
        setStatsMeta({
          sourceLabel: file.name,
          blankRowsRemoved: parsed.blankRowsRemoved,
          headingsDetected: 0,
          warnings: parsed.warnings,
        });
        setStep('review');
      } else {
        setSourceKind('txt');
        const parsed = parsePlainTextRoster(rawText);
        setTableData(null);
        setRows(parsed.rows);
        setStatsMeta({
          sourceLabel: file.name,
          blankRowsRemoved: parsed.blankRowsRemoved,
          headingsDetected: parsed.headingsDetected,
          warnings: [],
        });
        setStep('review');
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        setStep('source');
        setError('Roster import was canceled.');
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      setStep('source');
      setError(message);
    }
  };

  const handleParseManual = () => {
    setError(null);
    if (!manualText.trim()) {
      setError('Please paste at least one student name first.');
      return;
    }
    const parsed = parsePlainTextRoster(manualText);
    setTableData(null);
    setRows(parsed.rows);
    setStatsMeta({
      sourceLabel: 'Pasted list',
      blankRowsRemoved: parsed.blankRowsRemoved,
      headingsDetected: parsed.headingsDetected,
      warnings: [],
    });
    setStep('review');
  };

  const handlePreviewTyped = () => {
    setError(null);
    const nonEmpty = typedEntries.filter((e) => e.name.trim().length > 0);
    if (nonEmpty.length === 0) {
      setError('Please type at least one student name first.');
      return;
    }
    const importRows: ImportRow[] = nonEmpty.map((e) => ({
      tempId: createId('imp'),
      name: e.name.trim(),
      rollNumber: e.rollNumber.trim(),
      studentId: e.studentId.trim(),
      flaggedReasons: [],
      excluded: false,
      duplicateDecision: 'keep',
    }));
    setTableData(null);
    setRows(annotateDuplicates(importRows));
    setStatsMeta({
      sourceLabel: 'Typed names',
      blankRowsRemoved: typedEntries.length - nonEmpty.length,
      headingsDetected: 0,
      warnings: [],
    });
    setStep('review');
  };

  const updateTypedEntry = (tempId: string, patch: Partial<TypedStudentEntry>) => {
    setTypedEntries((prev) =>
      prev.map((entry) => (entry.tempId === tempId ? { ...entry, ...patch } : entry)),
    );
  };

  const addTypedEntryRow = () => {
    setTypedEntries((prev) => [
      ...prev,
      { tempId: createId('typ'), name: '', rollNumber: '', studentId: '' },
    ]);
  };

  const removeTypedEntryRow = (tempId: string) => {
    setTypedEntries((prev) =>
      prev.length <= 1
        ? [{ tempId: createId('typ'), name: '', rollNumber: '', studentId: '' }]
        : prev.filter((entry) => entry.tempId !== tempId),
    );
  };

  const updateRow = (tempId: string, patch: Partial<ImportRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.tempId !== tempId) return r;
        const next = { ...r, ...patch };
        if ('name' in patch && next.name.trim()) {
          // Clear missing-name warning once user supplies a name
          next.flaggedReasons = next.flaggedReasons.filter((f) => f !== 'Missing student name');
        }
        return next;
      }),
    );
  };

  const joinWithNext = (index: number) => {
    setRows((prev) => {
      if (index < 0 || index >= prev.length - 1) return prev;
      const a = prev[index];
      const b = prev[index + 1];
      const merged: ImportRow = {
        ...a,
        name: `${a.name} ${b.name}`.replace(/\s+/g, ' ').trim(),
        rollNumber: a.rollNumber || b.rollNumber,
        studentId: a.studentId || b.studentId,
        rawLine: `${a.rawLine ?? a.name} | ${b.rawLine ?? b.name}`,
        flaggedReasons: a.flaggedReasons.filter((f) => !f.includes('short')),
        excluded: false,
      };
      return [...prev.slice(0, index), merged, ...prev.slice(index + 2)];
    });
  };

  const splitRow = (index: number) => {
    setRows((prev) => {
      const target = prev[index];
      if (!target) return prev;
      const parts = target.name.trim().split(/\s+/);
      if (parts.length < 2) return prev;
      const mid = Math.ceil(parts.length / 2);
      const firstHalf = parts.slice(0, mid).join(' ');
      const secondHalf = parts.slice(mid).join(' ');
      const firstRow: ImportRow = { ...target, name: firstHalf };
      const secondRow: ImportRow = {
        tempId: createId('split'),
        name: secondHalf,
        rollNumber: '',
        studentId: '',
        sourcePage: target.sourcePage,
        flaggedReasons: ['Split entry — verify name'],
        excluded: false,
        duplicateDecision: 'keep',
      };
      return [...prev.slice(0, index), firstRow, secondRow, ...prev.slice(index + 1)];
    });
  };

  const moveRow = (index: number, delta: number) => {
    setRows((prev) => {
      const nextIdx = index + delta;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const deleteRow = (tempId: string) => {
    setRows((prev) => prev.filter((r) => r.tempId !== tempId));
  };

  const addBlankRow = () => {
    setRows((prev) => [
      ...prev,
      {
        tempId: createId('add'),
        name: '',
        rollNumber: '',
        studentId: '',
        flaggedReasons: [],
        excluded: false,
        duplicateDecision: 'keep',
      },
    ]);
  };

  const handleSave = async () => {
    setError(null);
    const trimmedName = className.trim();
    if (!existingClass && !trimmedName) {
      setError('Please enter a class name before saving this roster.');
      return;
    }

    const toSave = reannotated
      .filter((r) => !r.excluded && r.duplicateDecision !== 'skip' && r.name.trim().length > 0)
      .map((r) => ({
        name: r.name.trim(),
        rollNumber: r.rollNumber.trim(),
        studentId: r.studentId.trim(),
      }));

    if (toSave.length === 0) {
      setError('No active students are selected to save. Uncheck "exclude" or add a student name.');
      return;
    }

    setSaving(true);
    try {
      await onSaveRoster({
        targetClassId: existingClass?.id ?? null,
        className: existingClass?.name ?? trimmedName,
        description: existingClass?.description ?? classDescription.trim(),
        students: toSave,
      });
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save roster locally.');
    } finally {
      setSaving(false);
    }
  };

  const visibleRows = onlyFlagged
    ? reannotated.filter((r) => r.flaggedReasons.length > 0 || Boolean(r.duplicateType))
    : reannotated;

  const activeFileFormat =
    sourceKind !== 'paste' && sourceKind !== 'type' ? FILE_FORMAT_CONFIG[sourceKind] : null;

  return (
    <div
      className="modal-backdrop import-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-wizard-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && step !== 'processing') handleClose();
      }}
    >
      <div className="modal-panel wide import-modal-panel">
        <div className="modal-header">
          <div className="flex-row">
            <Upload size={20} />
            <h2 id="import-wizard-title" className="modal-title">
              {existingClass ? `Import students into "${existingClass.name}"` : 'Create class & import roster'}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={handleClose}
            aria-label="Close importer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="modal-body import-modal-body">
          {error && (
            <div className="banner error" role="alert">
              <AlertTriangle size={18} />
              <div className="banner-body">{error}</div>
            </div>
          )}

          {/* Always prompt for class name when creating a new class */}
          {!existingClass && (
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Class name (required)</span>
                <input
                  type="text"
                  className="input"
                  placeholder="e.g., CS 101 — Morning Section"
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">Optional description / room</span>
                <input
                  type="text"
                  className="input"
                  placeholder="e.g., Fall 2026 • Lab 3"
                  value={classDescription}
                  onChange={(e) => setClassDescription(e.target.value)}
                />
              </label>
            </div>
          )}

          {step === 'source' && (
            <>
              <label className="field" htmlFor="roster-format-select">
                <span className="field-label">Roster file format</span>
                <select
                  id="roster-format-select"
                  className="select"
                  value={sourceKind}
                  onChange={(e) => {
                    setSourceKind(e.target.value as SourceKind);
                    setError(null);
                  }}
                >
                  <optgroup label="Upload a file">
                    <option value="csv">{FILE_FORMAT_CONFIG.csv.label}</option>
                    <option value="excel">{FILE_FORMAT_CONFIG.excel.label}</option>
                    <option value="docx">{FILE_FORMAT_CONFIG.docx.label}</option>
                    <option value="txt">{FILE_FORMAT_CONFIG.txt.label}</option>
                  </optgroup>
                  <optgroup label="Enter manually">
                    <option value="paste">Paste a list</option>
                    <option value="type">Type names manually</option>
                  </optgroup>
                </select>
                <span className="field-hint">
                  Pick a format to show the upload button or manual entry option below.
                </span>
              </label>

              <div className="banner info" style={{ marginBottom: 0 }}>
                <ShieldCheck size={18} />
                <div className="banner-body">
                  <strong>100% private & on-device.</strong> Spreadsheets, Word documents, and student names are processed locally inside your browser and are never uploaded.
                </div>
              </div>

              {sourceKind === 'paste' ? (
                <div className="stack-sm">
                  <label className="field">
                    <span className="field-label">Paste a student list (one per line)</span>
                    <textarea
                      className="textarea"
                      rows={8}
                      placeholder={'01, Alex Rivera\n02, Maya Lin\n03) Omar Hassan\nPriya Nair (CS2404)'}
                      value={manualText}
                      onChange={(e) => setManualText(e.target.value)}
                    />
                    <span className="field-hint">
                      Accepts plain names, numbered/bulleted lists, tab-separated rows, or &quot;roll number, name&quot;.
                    </span>
                  </label>
                  <div>
                    <button type="button" className="btn btn-primary" onClick={handleParseManual}>
                      Preview roster
                    </button>
                  </div>
                </div>
              ) : sourceKind === 'type' ? (
                <div className="stack-sm">
                  <span className="field-label">Type student names manually</span>
                  <div className="list-stack">
                    {typedEntries.map((entry, idx) => (
                      <div key={entry.tempId} className="typed-row-grid">
                        <input
                          type="text"
                          className="input typed-name-input"
                          style={{ minHeight: 40 }}
                          placeholder={`Student ${idx + 1} name`}
                          aria-label={`Student ${idx + 1} name`}
                          value={entry.name}
                          onChange={(e) => updateTypedEntry(entry.tempId, { name: e.target.value })}
                        />
                        <input
                          type="text"
                          className="input"
                          style={{ minHeight: 40 }}
                          placeholder="Roll no."
                          aria-label={`Student ${idx + 1} roll number`}
                          value={entry.rollNumber}
                          onChange={(e) => updateTypedEntry(entry.tempId, { rollNumber: e.target.value })}
                        />
                        <input
                          type="text"
                          className="input"
                          style={{ minHeight: 40 }}
                          placeholder="Student ID"
                          aria-label={`Student ${idx + 1} ID`}
                          value={entry.studentId}
                          onChange={(e) => updateTypedEntry(entry.tempId, { studentId: e.target.value })}
                        />
                        <button
                          type="button"
                          className="icon-btn"
                          title="Remove line"
                          aria-label={`Remove line ${idx + 1}`}
                          onClick={() => removeTypedEntryRow(entry.tempId)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex-row flex-wrap">
                    <button type="button" className="btn btn-secondary" onClick={addTypedEntryRow}>
                      <Plus size={16} /> Add another row
                    </button>
                    <button type="button" className="btn btn-primary" onClick={handlePreviewTyped}>
                      Preview roster
                    </button>
                  </div>
                </div>
              ) : activeFileFormat ? (
                <>
                  <input
                    id="roster-file-input"
                    ref={fileInputRef}
                    type="file"
                    accept={activeFileFormat.accept}
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void handleFileChosen(file);
                    }}
                  />

                  <div className="upload-picker-card">
                    <div className="upload-picker-icon" aria-hidden="true">
                      {activeFileFormat.icon === 'spreadsheet' ? (
                        <FileSpreadsheet size={26} />
                      ) : (
                        <FileText size={26} />
                      )}
                    </div>
                    <strong style={{ fontSize: '1.02rem' }}>{activeFileFormat.heading}</strong>
                    <span className="text-sm text-muted" style={{ maxWidth: 460 }}>
                      {activeFileFormat.description}
                    </span>
                    <label
                      htmlFor="roster-file-input"
                      role="button"
                      tabIndex={0}
                      className="btn btn-primary upload-picker-btn"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                    >
                      <Upload size={18} />
                      {activeFileFormat.buttonLabel}
                    </label>
                  </div>
                </>
              ) : null}
            </>
          )}

          {step === 'processing' && (
            <div className="card-tonal stack-md" style={{ textAlign: 'center', padding: '32px 24px' }}>
              <FileSpreadsheet size={38} style={{ margin: '0 auto', color: 'var(--md-sys-color-primary)' }} />
              <div>
                <h3 style={{ margin: '0 0 6px' }}>Reading roster file locally on your device</h3>
                <p className="text-muted" style={{ margin: 0 }}>
                  {progress?.message ?? 'Reading roster file…'}
                </p>
              </div>
              <div className="progress-track" style={{ maxWidth: 420, margin: '0 auto' }}>
                <div
                  className="progress-fill"
                  style={{ width: `${Math.max(4, progress?.percent ?? 35)}%` }}
                />
              </div>
              <div>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => abortRef.current?.abort()}
                >
                  Cancel import
                </button>
              </div>
            </div>
          )}

          {step === 'review' && (
            <>
              {/* Column mapping controls for CSV / Excel / DOCX-table imports */}
              {tableData && (
                <div className="card-tonal stack-sm">
                  {excelState && excelState.sheetNames.length > 1 && (
                    <label className="field" style={{ maxWidth: 320 }}>
                      <span className="field-label">Excel worksheet</span>
                      <select
                        className="select"
                        value={excelState.selectedSheet}
                        onChange={(e) => handleSwitchExcelSheet(e.target.value)}
                      >
                        {excelState.sheetNames.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="flex-between flex-wrap">
                    <strong className="text-sm">Column mapping ({tableData.headers.length} columns detected)</strong>
                    <label className="flex-row text-sm" style={{ cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={mapping.hasHeader}
                        onChange={(e) => {
                          const nextHasHeader = e.target.checked;
                          const allRows = tableData.detectedMapping.hasHeader
                            ? [tableData.headers, ...tableData.rows]
                            : tableData.rows;
                          const updatedTable: ParsedTableResult = {
                            ...tableData,
                            headers: nextHasHeader
                              ? allRows[0].map((h, i) => h || `Column ${i + 1}`)
                              : allRows[0].map((_, i) => `Column ${i + 1}`),
                            rows: nextHasHeader ? allRows.slice(1) : allRows,
                            detectedMapping: { ...tableData.detectedMapping, hasHeader: nextHasHeader },
                          };
                          setTableData(updatedTable);
                          applyTableMapping(updatedTable, { ...mapping, hasHeader: nextHasHeader });
                        }}
                      />
                      First row is header
                    </label>
                  </div>
                  <div className="form-grid">
                    <label className="field">
                      <span className="field-label">Student Name column</span>
                      <select
                        className="select"
                        value={mapping.nameCol}
                        onChange={(e) =>
                          applyTableMapping(tableData, { ...mapping, nameCol: Number(e.target.value) })
                        }
                      >
                        {tableData.headers.map((h, idx) => (
                          <option key={idx} value={idx}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Roll Number column (optional)</span>
                      <select
                        className="select"
                        value={mapping.rollCol === null ? '' : String(mapping.rollCol)}
                        onChange={(e) =>
                          applyTableMapping(tableData, {
                            ...mapping,
                            rollCol: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                      >
                        <option value="">None</option>
                        {tableData.headers.map((h, idx) => (
                          <option key={idx} value={idx}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Student ID / Reg No. (optional)</span>
                      <select
                        className="select"
                        value={mapping.idCol === null ? '' : String(mapping.idCol)}
                        onChange={(e) =>
                          applyTableMapping(tableData, {
                            ...mapping,
                            idCol: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                      >
                        <option value="">None</option>
                        {tableData.headers.map((h, idx) => (
                          <option key={idx} value={idx}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              )}

              {/* Summary chips */}
              <div className="flex-row flex-wrap">
                <span className="chip present">
                  <CheckCircle2 size={14} /> {counts.included} ready to save
                </span>
                {statsMeta.blankRowsRemoved > 0 && (
                  <span className="chip">{statsMeta.blankRowsRemoved} blank rows removed</span>
                )}
                {statsMeta.headingsDetected > 0 && (
                  <span className="chip">{statsMeta.headingsDetected} headings flagged</span>
                )}
                {counts.duplicates > 0 && (
                  <span className="chip absent">
                    <AlertTriangle size={14} /> {counts.duplicates} duplicate warning{counts.duplicates === 1 ? '' : 's'}
                  </span>
                )}
                {counts.needsReview > 0 && (
                  <span className="chip warn">
                    {counts.needsReview} row{counts.needsReview === 1 ? '' : 's'} need review
                  </span>
                )}
              </div>

              {statsMeta.warnings.map((w, i) => (
                <div key={i} className="banner warn" style={{ marginBottom: 0 }}>
                  <AlertTriangle size={18} />
                  <div className="banner-body">{w}</div>
                </div>
              ))}

              <div className="flex-between flex-wrap">
                <div className="flex-row flex-wrap">
                  <button
                    type="button"
                    className={`btn btn-sm ${!onlyFlagged ? 'btn-tonal' : 'btn-outline'}`}
                    onClick={() => setOnlyFlagged(false)}
                  >
                    All rows ({reannotated.length})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${onlyFlagged ? 'btn-tonal' : 'btn-outline'}`}
                    onClick={() => setOnlyFlagged(true)}
                  >
                    Issues & duplicates ({counts.duplicates + counts.needsReview})
                  </button>
                </div>
                <div className="flex-row">
                  <button type="button" className="btn btn-sm btn-secondary" onClick={addBlankRow}>
                    <Plus size={15} /> Add row
                  </button>
                  <button type="button" className="btn btn-sm btn-outline" onClick={resetToSource}>
                    Choose another file
                  </button>
                </div>
              </div>

              <div className="import-preview-table-wrap">
                <table className="data-table import-preview-table">
                  <thead>
                    <tr>
                      <th>Keep</th>
                      <th>Student Name</th>
                      <th>Roll No.</th>
                      <th>Student ID</th>
                      <th>Notes / Flags</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.length === 0 ? (
                      <tr className="import-empty-row">
                        <td colSpan={6} style={{ textAlign: 'center', padding: 24 }}>
                          No rows match this filter.
                        </td>
                      </tr>
                    ) : (
                      visibleRows.map((row) => {
                        const actualIdx = reannotated.findIndex((x) => x.tempId === row.tempId);
                        const rowClass = row.excluded || row.duplicateDecision === 'skip'
                          ? 'row-excluded'
                          : row.duplicateType
                            ? 'row-dup'
                            : row.flaggedReasons.length > 0
                              ? 'row-flagged'
                              : '';
                        const hasMeta =
                          Boolean(row.sourcePage) ||
                          (typeof row.confidence === 'number' && row.confidence > 0) ||
                          Boolean(row.duplicateType) ||
                          row.flaggedReasons.length > 0;

                        return (
                          <tr key={row.tempId} className={rowClass}>
                            <td className="col-keep">
                              <label className="import-keep-label">
                                <input
                                  type="checkbox"
                                  checked={!row.excluded}
                                  aria-label={`Include ${row.name || 'row'}`}
                                  onChange={(e) => updateRow(row.tempId, { excluded: !e.target.checked })}
                                />
                                <span className="import-mobile-only">#{actualIdx + 1} Keep</span>
                              </label>
                            </td>
                            <td className="col-name">
                              <span className="import-mobile-field-label">Student Name</span>
                              <input
                                type="text"
                                className="input"
                                style={{ minHeight: 40, padding: '6px 10px' }}
                                value={row.name}
                                placeholder="Student name"
                                aria-label={`Student ${actualIdx + 1} name`}
                                onChange={(e) => updateRow(row.tempId, { name: e.target.value })}
                              />
                              {row.name.trim().length > 24 && (
                                <span className="import-full-name-wrap">{row.name}</span>
                              )}
                            </td>
                            <td className="col-roll">
                              <span className="import-mobile-field-label">Roll No.</span>
                              <input
                                type="text"
                                className="input"
                                style={{ minHeight: 40, padding: '6px 10px' }}
                                value={row.rollNumber}
                                placeholder="Roll"
                                aria-label={`Student ${actualIdx + 1} roll number`}
                                onChange={(e) => updateRow(row.tempId, { rollNumber: e.target.value })}
                              />
                            </td>
                            <td className="col-id">
                              <span className="import-mobile-field-label">Student ID</span>
                              <input
                                type="text"
                                className="input"
                                style={{ minHeight: 40, padding: '6px 10px' }}
                                value={row.studentId}
                                placeholder="ID"
                                aria-label={`Student ${actualIdx + 1} ID`}
                                onChange={(e) => updateRow(row.tempId, { studentId: e.target.value })}
                              />
                            </td>
                            <td className={`col-notes${hasMeta ? '' : ' col-notes-empty'}`}>
                              <div className="stack-sm" style={{ gap: 4 }}>
                                <div className="flex-row flex-wrap" style={{ gap: 4 }}>
                                  {row.sourcePage && (
                                    <span className="chip info" style={{ padding: '2px 7px', fontSize: '0.7rem' }}>
                                      p.{row.sourcePage}
                                    </span>
                                  )}
                                  {typeof row.confidence === 'number' && row.confidence > 0 && (
                                    <span
                                      className={`chip ${row.confidence < 75 ? 'warn' : ''}`}
                                      style={{ padding: '2px 7px', fontSize: '0.7rem' }}
                                    >
                                      {row.confidence}% OCR
                                    </span>
                                  )}
                                </div>
                                {row.duplicateType && (
                                  <div className="flex-row flex-wrap" style={{ gap: 4 }}>
                                    <span className="chip absent" style={{ padding: '2px 7px', fontSize: '0.7rem' }}>
                                      Duplicate {row.duplicateType === 'both' ? 'name & ID' : row.duplicateType}
                                    </span>
                                    <select
                                      className="select"
                                      style={{ minHeight: 28, padding: '2px 6px', fontSize: '0.74rem', width: 'auto' }}
                                      value={row.duplicateDecision ?? 'keep'}
                                      onChange={(e) =>
                                        updateRow(row.tempId, {
                                          duplicateDecision: e.target.value as 'keep' | 'skip',
                                        })
                                      }
                                    >
                                      <option value="keep">Keep</option>
                                      <option value="skip">Skip</option>
                                    </select>
                                  </div>
                                )}
                                {row.flaggedReasons.map((reason, rIdx) => (
                                  <span key={rIdx} className="text-sm" style={{ fontSize: '0.72rem', color: 'var(--color-warn)' }}>
                                    {reason}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="col-actions">
                              <div className="flex-row flex-wrap" style={{ gap: 2 }}>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  style={{ width: 30, height: 30 }}
                                  title="Move up"
                                  disabled={actualIdx <= 0}
                                  onClick={() => moveRow(actualIdx, -1)}
                                >
                                  <ArrowUp size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  style={{ width: 30, height: 30 }}
                                  title="Move down"
                                  disabled={actualIdx >= reannotated.length - 1}
                                  onClick={() => moveRow(actualIdx, 1)}
                                >
                                  <ArrowDown size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  style={{ width: 30, height: 30 }}
                                  title="Join with next row"
                                  disabled={actualIdx >= reannotated.length - 1}
                                  onClick={() => joinWithNext(actualIdx)}
                                >
                                  <Merge size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  style={{ width: 30, height: 30 }}
                                  title="Split name into two rows"
                                  disabled={row.name.trim().split(/\s+/).length < 2}
                                  onClick={() => splitRow(actualIdx)}
                                >
                                  <Split size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  style={{ width: 30, height: 30, color: 'var(--color-absent)' }}
                                  title="Delete row"
                                  onClick={() => deleteRow(row.tempId)}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={handleClose}>
            Cancel
          </button>
          {step === 'review' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSave}
              disabled={saving || counts.included === 0}
            >
              <CheckCircle2 size={18} />
              {saving ? 'Saving…' : `Save roster (${counts.included})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
