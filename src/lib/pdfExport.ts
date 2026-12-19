import type { jsPDF as JsPdfType } from 'jspdf';
import type { AttendanceSession, PdfMetadataInput } from '../types';
import { formatReadableDate, formatReadableTime, sanitizeFilenameSegment } from './id';
import { getSessionStats } from './attendance';
import { saveGeneratedBytes } from './fileSave';

export function buildAbsenteePdfFilename(className: string, subject: string, dateStr: string): string {
  const cls = sanitizeFilenameSegment(className, 'Class');
  const subj = sanitizeFilenameSegment(subject || 'Attendance', 'Attendance');
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : 'date';
  return `${cls}_${subj}_Absentees_${datePart}.pdf`;
}

export interface BuiltAbsenteePdf {
  doc: JsPdfType;
  filename: string;
  absentCount: number;
  presentCount: number;
  totalCount: number;
}

/**
 * Build a clean, printable A4 absentee report PDF entirely locally.
 * Dynamically imports jsPDF & autotable so they do not bloat cold startup on budget phones.
 */
export async function buildAbsenteePdf(
  session: AttendanceSession,
  metadata: PdfMetadataInput,
): Promise<BuiltAbsenteePdf> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const stats = getSessionStats(session);
  const subject = metadata.subject.trim() || session.subject.trim() || 'General Attendance';
  const dateStr = metadata.dateStr.trim() || session.dateStr;
  const timeStr = metadata.timeStr.trim() || session.timeStr;
  const notes = (metadata.notes ?? session.notes ?? '').trim();
  const filename = buildAbsenteePdfFilename(session.classNameSnapshot, subject, dateStr);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;

  // Accent header strip
  doc.setFillColor(143, 76, 56); // Material primary terracotta
  doc.rect(0, 0, pageWidth, 6, 'F');

  // Title block
  doc.setTextColor(35, 25, 23);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(19);
  doc.text('Absentee Attendance Report', marginX, 20);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(83, 67, 63);
  doc.text(session.classNameSnapshot, marginX, 27);

  // Subtle summary box
  doc.setFillColor(255, 241, 237);
  doc.setDrawColor(216, 194, 188);
  doc.roundedRect(marginX, 33, pageWidth - marginX * 2, notes ? 32 : 25, 3, 3, 'FD');

  doc.setFontSize(9.5);
  doc.setTextColor(83, 67, 63);
  doc.setFont('helvetica', 'bold');
  doc.text('Subject:', marginX + 5, 41);
  doc.text('Date:', marginX + 5, 48);
  doc.text('Time:', marginX + 95, 48);
  doc.text('Present:', marginX + 5, 55);
  doc.text('Absent:', marginX + 55, 55);
  doc.text('Total:', marginX + 105, 55);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(35, 25, 23);
  doc.text(subject, marginX + 24, 41);
  doc.text(formatReadableDate(dateStr), marginX + 24, 48);
  doc.text(formatReadableTime(timeStr), marginX + 110, 48);
  doc.text(String(stats.present), marginX + 24, 55);
  doc.setTextColor(185, 45, 25);
  doc.setFont('helvetica', 'bold');
  doc.text(String(stats.absent), marginX + 72, 55);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(35, 25, 23);
  doc.text(String(stats.total), marginX + 120, 55);

  if (notes) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(83, 67, 63);
    doc.text('Notes:', marginX + 5, 61.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(35, 25, 23);
    const trimmedNotes = notes.length > 95 ? `${notes.slice(0, 92)}...` : notes;
    doc.text(trimmedNotes, marginX + 24, 61.5);
  }

  let cursorY = notes ? 74 : 67;

  if (stats.absentees.length === 0) {
    doc.setFillColor(211, 245, 233);
    doc.setDrawColor(107, 196, 167);
    doc.roundedRect(marginX, cursorY, pageWidth - marginX * 2, 24, 3, 3, 'FD');
    doc.setTextColor(6, 69, 53);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('Full Attendance — Zero Absentees', marginX + 6, cursorY + 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(
      `All ${stats.total} students in ${session.classNameSnapshot} were marked Present for this session.`,
      marginX + 6,
      cursorY + 17,
    );
    cursorY += 36;
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(35, 25, 23);
    doc.text(`Absent Students (${stats.absentees.length})`, marginX, cursorY);
    cursorY += 4;

    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, bottom: 32 },
      head: [['#', 'Roll No.', 'Student ID', 'Student Name']],
      body: stats.absentees.map((s, idx) => [
        String(idx + 1),
        s.rollNumber || '—',
        s.studentId || '—',
        s.name,
      ]),
      theme: 'striped',
      headStyles: {
        fillColor: [143, 76, 56],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 9.5,
      },
      bodyStyles: {
        textColor: [35, 25, 23],
        fontSize: 9.5,
        cellPadding: 3.2,
      },
      alternateRowStyles: {
        fillColor: [255, 248, 246],
      },
      columnStyles: {
        0: { cellWidth: 12, halign: 'center' },
        1: { cellWidth: 28 },
        2: { cellWidth: 38 },
        3: { cellWidth: 'auto' },
      },
    });

    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 20;
    cursorY = finalY + 12;
  }

  // Page numbers on all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(133, 115, 110);
    doc.text(
      `Generated locally on device — ${session.classNameSnapshot} (${subject})`,
      marginX,
      pageHeight - 10,
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 10, {
      align: 'right',
    });
  }

  return {
    doc,
    filename,
    absentCount: stats.absent,
    presentCount: stats.present,
    totalCount: stats.total,
  };
}

export async function downloadAbsenteePdf(
  session: AttendanceSession,
  metadata: PdfMetadataInput,
): Promise<{ filename: string; absentCount: number }> {
  const built = await buildAbsenteePdf(session, metadata);
  const bytes = new Uint8Array(built.doc.output('arraybuffer'));
  await saveGeneratedBytes(
    built.filename,
    bytes,
    'application/pdf',
    'Save or share absentee PDF',
  );
  return { filename: built.filename, absentCount: built.absentCount };
}
