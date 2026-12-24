import React, { useMemo, useState } from 'react';
import { Download, Eye, FileText, X, AlertCircle } from 'lucide-react';
import type { AttendanceSession } from '../types';
import { buildAbsenteePdfFilename, downloadAbsenteePdf } from '../lib/pdfExport';
import { getSessionStats } from '../lib/attendance';
import { formatReadableDate, formatReadableTime, getLocalDateStr, getLocalTimeStr } from '../lib/id';
import { useBackHandler } from '../lib/backNavigation';

interface PdfExportModalProps {
  open: boolean;
  session: AttendanceSession;
  onClose: () => void;
  onDownloaded: (filename: string, updatedMeta: { subject: string; dateStr: string; timeStr: string; notes: string }) => void;
}

export const PdfExportModal: React.FC<PdfExportModalProps> = ({
  open,
  session,
  onClose,
  onDownloaded,
}) => {
  const [subject, setSubject] = useState(session.subject || '');
  const [dateStr, setDateStr] = useState(session.dateStr || getLocalDateStr());
  const [timeStr, setTimeStr] = useState(session.timeStr || getLocalTimeStr());
  const [notes, setNotes] = useState(session.notes || '');
  const [showPreview, setShowPreview] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const stats = useMemo(() => getSessionStats(session), [session]);
  const filename = buildAbsenteePdfFilename(
    session.classNameSnapshot,
    subject || 'Attendance',
    dateStr || session.dateStr,
  );

  useBackHandler(open, () => {
    if (!downloading) {
      onClose();
    }
    return true;
  });

  if (!open) return null;

  const handleDownload = async () => {
    setError(null);
    if (!dateStr) {
      setError('Please enter a valid attendance date.');
      return;
    }
    setDownloading(true);
    try {
      // Yield a frame so "Generating…" paints immediately on slower phone CPUs
      await new Promise((resolve) => setTimeout(resolve, 0));
      const result = await downloadAbsenteePdf(session, {
        subject: subject.trim() || 'General Attendance',
        dateStr,
        timeStr: timeStr || getLocalTimeStr(),
        notes,
      });
      onDownloaded(result.filename, {
        subject: subject.trim(),
        dateStr,
        timeStr,
        notes,
      });
      onClose();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setError(`Could not generate the PDF locally (${detail}). Please try again.`);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel wide">
        <div className="modal-header">
          <div className="flex-row">
            <FileText size={20} />
            <h2 id="pdf-modal-title" className="modal-title">
              Create Absentee PDF
            </h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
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

          <p className="text-muted text-sm" style={{ margin: 0 }}>
            Generated completely on your device (A4 printable layout with page numbers). Nothing is uploaded or printed automatically.
          </p>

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
              {showPreview ? 'Hide preview' : 'Preview layout'}
            </button>
          </div>

          {showPreview && (
            <div className="pdf-preview-sheet" aria-label="Absentee PDF preview">
              <div className="pdf-preview-strip" />
              <h3 style={{ margin: '0 0 2px', fontSize: '1.15rem' }}>Absentee Attendance Report</h3>
              <p style={{ margin: '0 0 12px', color: '#53433f' }}>{session.classNameSnapshot}</p>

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
                <div><strong>Subject:</strong> {subject.trim() || 'General Attendance'}</div>
                <div><strong>Date:</strong> {formatReadableDate(dateStr)}</div>
                <div><strong>Time:</strong> {formatReadableTime(timeStr)}</div>
                <div><strong>Present:</strong> {stats.present}</div>
                <div><strong>Absent:</strong> <span style={{ color: '#b92d19', fontWeight: 700 }}>{stats.absent}</span></div>
                <div><strong>Total:</strong> {stats.total}</div>
              </div>

              {stats.absentees.length === 0 ? (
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
                      {stats.absentees.slice(0, 12).map((s, idx) => (
                        <tr key={s.id}>
                          <td>{idx + 1}</td>
                          <td>{s.rollNumber || '—'}</td>
                          <td>{s.studentId || '—'}</td>
                          <td>{s.name}</td>
                        </tr>
                      ))}
                      {stats.absentees.length > 12 && (
                        <tr>
                          <td colSpan={4} style={{ textAlign: 'center', fontStyle: 'italic' }}>
                            … and {stats.absentees.length - 12} more absent students (all included in downloaded PDF)
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Skip PDF
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleDownload()}
            disabled={downloading}
          >
            <Download size={18} />
            {downloading ? 'Generating…' : 'Download PDF'}
          </button>
        </div>
      </div>
    </div>
  );
};
