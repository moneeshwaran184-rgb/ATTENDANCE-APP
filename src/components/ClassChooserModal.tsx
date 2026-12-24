import React from 'react';
import { ArrowRight, Plus, Users, X } from 'lucide-react';
import type { ClassGroup, Student } from '../types';
import { useBackHandler } from '../lib/backNavigation';

interface ClassChooserModalProps {
  open: boolean;
  classes: ClassGroup[];
  students: Student[];
  onClose: () => void;
  onSelectClass: (classId: string) => void;
  onOpenRoster: (classId: string) => void;
  onCreateImportClass: () => void;
}

export const ClassChooserModal: React.FC<ClassChooserModalProps> = ({
  open,
  classes,
  students,
  onClose,
  onSelectClass,
  onOpenRoster,
  onCreateImportClass,
}) => {
  useBackHandler(open, () => {
    onClose();
    return true;
  });

  if (!open) return null;

  const activeClasses = classes.filter((c) => !c.archived);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="choose-class-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel">
        <div className="modal-header">
          <div className="flex-row">
            <Users size={20} />
            <h2 id="choose-class-title" className="modal-title">
              Choose a class
            </h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          {activeClasses.length === 0 ? (
            <div className="empty-state" style={{ padding: '28px 18px' }}>
              <div className="empty-icon">
                <Users size={26} />
              </div>
              <h3 style={{ margin: 0 }}>Add a class roster first</h3>
              <p className="text-muted text-sm" style={{ margin: 0, maxWidth: 340 }}>
                There are no active classes yet. Create a class and import or enter its student roster before taking attendance.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  onClose();
                  onCreateImportClass();
                }}
              >
                <Plus size={18} />
                Create / import class
              </button>
            </div>
          ) : (
            <>
              <p className="text-muted text-sm" style={{ margin: 0 }}>
                Select the specific class you want to take attendance for. Marking will not begin until you confirm on the next step.
              </p>
              <div className="list-stack">
                {activeClasses.map((cls) => {
                  const count = students.filter((s) => s.classId === cls.id).length;
                  const ready = count > 0;
                  return (
                    <div key={cls.id} className="list-row" style={{ flexWrap: 'wrap' }}>
                      <div className="list-row-main">
                        <div className="flex-row flex-wrap" style={{ gap: 6, marginBottom: 4 }}>
                          <span className="list-row-title">{cls.name}</span>
                          {ready ? (
                            <span className="chip present" style={{ fontSize: '0.72rem', padding: '2px 9px' }}>
                              Ready
                            </span>
                          ) : (
                            <span className="chip warn" style={{ fontSize: '0.72rem', padding: '2px 9px' }}>
                              Roster needed
                            </span>
                          )}
                        </div>
                        <p className="list-row-sub">
                          {count} student{count === 1 ? '' : 's'}
                          {cls.description ? ` • ${cls.description}` : ''}
                        </p>
                      </div>

                      {ready ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => onSelectClass(cls.id)}
                        >
                          Select <ArrowRight size={15} />
                        </button>
                      ) : (
                        <div className="flex-row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            disabled
                          >
                            Take attendance
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-tonal"
                            onClick={() => {
                              onClose();
                              onOpenRoster(cls.id);
                            }}
                          >
                            Open roster
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
