import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FileType,
  HardDrive,
  X,
} from 'lucide-react';
import type { AttendanceSession } from '../types';
import {
  buildPlainTextSummary,
  buildSessionExportFilename,
  exportSessionFile,
  type SessionExportFormat,
} from '../lib/sessionExport';
import { getSessionStats } from '../lib/attendance';
import { formatReadableDate, formatReadableTime, getLocalDateStr, getLocalTimeStr } from '../lib/id';
import { useBackHandler } from '../lib/backNavigation';

interface ExportAttendanceModalProps {
  open: boolean;
  session: AttendanceSession;
  initialFormat?: SessionExportFormat;
  onClose: () => void;
  onExported: (
    filename: string,
    format: SessionExportFormat,
    updatedMeta: { subject: string; dateStr: string; timeStr: string; notes: string },
  ) => void;
}

const FORMAT_LABELS: Record<SessionExportFormat, string> = {
  pdf: 'PDF absentee report',
  docx: 'Word document (.docx)',
  xlsx: 'Excel workbook (.xlsx)',
  csv: 'CSV spreadsheet (.csv)',
  txt: 'Plain text (.txt)',
};

export const ExportAttendanceModal: React.FC<ExportAttendanceModalProps> = ({
  open,
  session,
  initialFormat = 'pdf',
  onClose,
  onExported,
}) => {
  const [format, setFormat] = useState<SessionExportFormat>(initialFormat);
  const [subject, setSubject] = useState(session.subject || '');
  const [dateStr, setDateStr] = useState(session.dateStr || getLocalDateStr());
  const [timeStr, setTimeStr] = useState(session.timeStr || getLocalTimeStr());
  const [notes, setNotes] = useState(session.notes || '');
  const [showPreview, setShowPreview] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stats = useMemo(() => getSessionStats(session), [session]);

  const effectiveMeta = useMemo(
    () => ({
      subject: subject.trim() || 'General Attendance',
      dateStr: dateStr || session.dateStr,
      timeStr: timeStr || session.timeStr,
      notes,
    }),
    [subject, dateStr, timeStr, notes, session.dateStr, session.timeStr],
  );

  const filename = buildSessionExportFilename(
    session.classNameSnapshot,
    effectiveMeta.subject,
    effectiveMeta.dateStr,
    format,
  );

  const plainPreview = useMemo(
    () => (format === 'txt' ? buildPlainTextSummary(session, effectiveMeta) : ''),
    [format, session, effectiveMeta],
  );

  useBackHandler(open, () => {
    if (!exporting) {
      onClose();
    }
    return true;
  });

  if (!open) return null;

  const handleExport = async () => {
    setError(null);
    if (!dateStr) {
      setError('Please enter a valid attendance date.');
      return;
    }
    setExporting(true);
    try {
      // Yield a frame so "Exporting…" paints smoothly on slower phones before heavy builders run
      await new Promise((resolve) => setTimeout(resolve, 0));
      const result = await exportSessionFile(format, session, effectiveMeta);
      onExported(result.filename, format, {
        subject: subject.trim(),
        dateStr,
        timeStr,
        notes,
      });
      onClose();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setError(`Could not create ${format.toUpperCase()} locally (${detail}). Please try again.`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-attendance-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !exporting) onClose();
      }}
    >
      <div className="modal-panel wide">
        <div className="modal-header">
          <div className="flex-row">
            <Download size={20} />
            <h2 id="export-attendance-title" className="modal-title">
              Export attendance
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
            disabled={exporting}
          >
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          {error && (
            <div className="banner error" role="alert">
              <AlertCircle size={18} />
              <div className="banner-body">{error}</div>
            </div>
          )}

          {/* Two-column format selector mirroring the roster import chooser */}
          <div className="import-choice-grid" role="radiogroup" aria-label="Export format">
            <div className="import-choice-column">
              <p className="import-choice-heading">Printable reports</p>
              <button
                type="button"
                role="radio"
                aria-checked={format === 'pdf'}
                className={`import-choice-card ${format === 'pdf' ? 'active' : ''}`}
                onClick={() => setFormat('pdf')}
              >
                <FileText size={20} style={{ flexShrink: 0 }} />
                <span className="import-choice-text">
                  <span className="import-choice-title">PDF (.pdf)</span>
                  <span className="import-choice-sub">Printable A4 absentee report with page numbers</span>
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={format === 'docx'}
                className={`import-choice-card ${format === 'docx' ? 'active' : ''}`}
                onClick={() => setFormat('docx')}
              >
                <FileType size={20} style={{ flexShrink: 0 }} />
                <span className="import-choice-text">
                  <span className="import-choice-title">Word document (.docx)</span>
                  <span className="import-choice-sub">Printable full attendance table + absentee summary</span>
                </span>
              </button>
            </div>

            <div className="import-choice-column">
              <p className="import-choice-heading">Spreadsheets &amp; text</p>
              <button
                type="button"
                role="radio"
                aria-checked={format === 'xlsx'}
                className={`import-choice-card ${format === 'xlsx' ? 'active' : ''}`}
                onClick={() => setFormat('xlsx')}
              >
                <FileSpreadsheet size={20} style={{ flexShrink: 0 }} />
                <span className="import-choice-text">
                  <span className="import-choice-title">Excel workbook (.xlsx)</span>
                  <span className="import-choice-sub">Valid workbook with Summary &amp; Attendance sheets</span>
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={format === 'csv'}
                className={`import-choice-card ${format === 'csv' ? 'active' : ''}`}
                onClick={() => setFormat('csv')}
              >
                <FileSpreadsheet size={20} style={{ flexShrink: 0 }} />
                <span className="import-choice-text">
                  <span className="import-choice-title">CSV (.csv)</span>
                  <span className="import-choice-sub">Spreadsheet list of Present / Absent status</span>
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={format === 'txt'}
                className={`import-choice-card ${format === 'txt' ? 'active' : ''}`}
                onClick={() => setFormat('txt')}
              >
                <FileText size={20} style={{ flexShrink: 0 }} />
                <span className="import-choice-text">
                  <span className="import-choice-title">Plain text (.txt)</span>
                  <span className="import-choice-sub">Simple readable summary for notes or messages</span>
                </span>
              </button>
            </div>
          </div>

          {/* Clearly distinguish single-session export from full-app JSON backup */}
          <div className="banner info" style={{ marginBottom: 0 }}>
            <HardDrive size={17} style={{ flexShrink: 0, marginTop: 2 }} />
            <div className="banner-body text-sm">
              <strong>Per-session export only.</strong> To save a <strong>full-app JSON backup</strong> of <em>all</em> classes, rosters, and history, use <strong>Settings → Backup &amp; restore → Save backup file</strong>.
            </div>
          </div>

          {/* Editable metadata */}
          <div className="form-grid">
            <label className="field">
              <span className="field-label">Subject</span>
              <input
                type="text"
                className="input"
                placeholder="e.g., Data Structures"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Attendance date</span>
              <input
                type="date"
                className="input"
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Attendance time</span>
              <input
                type="time"
                className="input"
                value={timeStr}
                onChange={(e) => setTimeStr(e.target.value)}
              />
            </label>
          </div>

          <label className="field">
            <span className="field-label">Optional notes</span>
            <input
              type="text"
              className="input"
              placeholder="e.g., Morning section, Lab exam"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          <div className="flex-between flex-wrap">
            <span className="text-sm text-muted">
              Filename: <strong className="text-mono">{filename}</strong>
            </span>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => setShowPreview((p) => !p)}
            >
              <Eye size={16} />
              {showPreview ? 'Hide preview' : 'Preview'}
            </button>
          </div>

          {/* Live format-specific preview */}
          {showPreview && (
            format === 'txt' ? (
              <pre
                className="card-tonal text-mono text-sm"
                style={{
                  margin: 0,
                  maxHeight: 280,
                  overflowY: 'auto',
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.45,
                }}
              >
                {plainPreview}
              </pre>
            ) : (
              <div className="pdf-preview-sheet" aria-label="Export preview">
                <div className="pdf-preview-strip" />
                <h3 style={{ margin: '0 0 2px', fontSize: '1.12rem' }}>
                  {format === 'pdf' ? 'Absentee Attendance Report' : 'Class Attendance Report'}
                </h3>
                <p style={{ margin: '0 0 12px', color: '#53433f' }}>
                  {session.classNameSnapshot} — {effectiveMeta.subject}
                </p>

                <div
                  style={{
                    background: '#fff1ed',
                    border: '1px solid #d8c2bc',
                    borderRadius: 8,
                    padding: '10px 12px',
                    marginBottom: 14,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                    gap: 6,
                  }}
                >
                  <div><strong>Date:</strong> {formatReadableDate(effectiveMeta.dateStr)}</div>
                  <div><strong>Time:</strong> {formatReadableTime(effectiveMeta.timeStr)}</div>
                  <div><strong>Present:</strong> {stats.present}</div>
                  <div><strong>Absent:</strong> <span style={{ color: '#b92d19', fontWeight: 700 }}>{stats.absent}</span></div>
                  <div><strong>Total:</strong> {stats.total}</div>
                </div>

                {format === 'docx' && (
                  <p style={{ margin: '0 0 12px', fontSize: '0.84rem', color: '#231917' }}>
                    <strong>Absentee summary:</strong>{' '}
                    {stats.absentees.length === 0
                      ? 'Full attendance — zero absentees.'
                      : stats.absentees
                          .slice(0, 6)
                          .map((a) => (a.rollNumber ? `${a.name} (${a.rollNumber})` : a.name))
                          .join(', ') +
                        (stats.absentees.length > 6 ? `, +${stats.absentees.length - 6} more` : '')}
                  </p>
                )}

                {format === 'pdf' ? (
                  stats.absentees.length === 0 ? (
                    <div
                      style={{
                        background: '#d3f5e9',
                        border: '1px solid #6bc4a7',
                        color: '#064535',
                        borderRadius: 8,
                        padding: 12,
                        fontWeight: 600,
                      }}
                    >
                      Full Attendance — Zero Absentees ({stats.total} Present)
                    </div>
                  ) : (
                    <div className="table-wrap" style={{ borderColor: '#d8c2bc' }}>
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th style={{ background: '#8f4c38', color: '#fff' }}>#</th>
                            <th style={{ background: '#8f4c38', color: '#fff' }}>Roll No.</th>
                            <th style={{ background: '#8f4c38', color: '#fff' }}>Student ID</th>
                            <th style={{ background: '#8f4c38', color: '#fff' }}>Student Name</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stats.absentees.slice(0, 10).map((s, idx) => (
                            <tr key={s.id}>
                              <td>{idx + 1}</td>
                              <td>{s.rollNumber || '—'}</td>
                              <td>{s.studentId || '—'}</td>
                              <td>{s.name}</td>
                            </tr>
                          ))}
                          {stats.absentees.length > 10 && (
                            <tr>
                              <td colSpan={4} style={{ textAlign: 'center', fontStyle: 'italic' }}>
                                … and {stats.absentees.length - 10} more absentees included in the file
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  )
                ) : (
                  <div className="table-wrap" style={{ borderColor: '#d8c2bc' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th style={{ background: '#8f4c38', color: '#fff' }}>#</th>
                          <th style={{ background: '#8f4c38', color: '#fff' }}>Roll No.</th>
                          <th style={{ background: '#8f4c38', color: '#fff' }}>Student ID</th>
                          <th style={{ background: '#8f4c38', color: '#fff' }}>Student Name</th>
                          <th style={{ background: '#8f4c38', color: '#fff' }}>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {session.rosterSnapshot.slice(0, 10).map((s, idx) => {
                          const mark = session.marks[s.id];
                          return (
                            <tr key={s.id}>
                              <td>{idx + 1}</td>
                              <td>{s.rollNumber || '—'}</td>
                              <td>{s.studentId || '—'}</td>
                              <td>{s.name}</td>
                              <td style={{ fontWeight: 700, color: mark === 'present' ? '#064535' : mark === 'absent' ? '#b92d19' : '#53433f' }}>
                                {mark === 'present' ? 'Present' : mark === 'absent' ? 'Absent' : 'Unmarked'}
                              </td>
                            </tr>
                          );
                        })}
                        {session.rosterSnapshot.length > 10 && (
                          <tr>
                            <td colSpan={5} style={{ textAlign: 'center', fontStyle: 'italic' }}>
                              … and {session.rosterSnapshot.length - 10} more students included in the file
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          )}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn btn-outline"
            onClick={onClose}
            disabled={exporting}
          >
            Cancel export
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleExport()}
            disabled={exporting}
          >
            <Download size={18} />
            {exporting ? 'Exporting…' : `Download ${FORMAT_LABELS[format]}`}
          </button>
        </div>
      </div>
    </div>
  );
};
