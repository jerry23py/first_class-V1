import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FileText,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  annotateCourseDuplicates,
  reorderTopicDrafts,
  splitCourseDraftAtTopic,
  validateCourseDraftsForImport,
} from '../../domain/courseImportEngine.ts';
import { commitBulkCourseImport } from '../../services/academicService.ts';
import { parseCourseOutlineText } from '../../services/courseImportService.ts';
import type {
  AcademicCourse,
  CourseDuplicateAction,
  ParsedCourseDraft,
  ParsedTopicDraft,
} from '../../types/domain.ts';

interface BulkCourseImportPanelProps {
  userId: string;
  semesterId: string;
  semesterLabel?: string;
  institution?: string;
  department?: string;
  existingCourses: AcademicCourse[];
  onImported: (summary: { createdCourses: number; updatedCourses: number; createdTopics: number }) => Promise<void> | void;
  onCancel?: () => void;
}

export function BulkCourseImportPanel({
  userId,
  semesterId,
  semesterLabel,
  institution,
  department,
  existingCourses,
  onImported,
  onCancel,
}: BulkCourseImportPanelProps) {
  const [step, setStep] = useState<'paste' | 'review'>('paste');
  const [rawText, setRawText] = useState('');
  const [drafts, setDrafts] = useState<ParsedCourseDraft[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [unparsedExcerpt, setUnparsedExcerpt] = useState('');
  const [modelUsed, setModelUsed] = useState('gemini-helium');
  const [showOriginal, setShowOriginal] = useState(false);

  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleParse = async () => {
    setErrorMsg(null);
    if (rawText.trim().length < 10) {
      setErrorMsg('Paste your course outline or syllabus text first (at least 10 characters).');
      return;
    }
    setParsing(true);
    try {
      const res = await parseCourseOutlineText({
        rawText,
        institution,
        department,
        semesterLabel,
      });
      const annotated = annotateCourseDuplicates(res.courses, existingCourses, semesterId);
      setDrafts(annotated);
      setWarnings(res.warnings);
      setUnparsedExcerpt(res.unparsedExcerpt);
      setModelUsed(res.model);
      if (annotated.length === 0) {
        setErrorMsg(
          'No structured courses could be confidently extracted from that text. Review the warnings below or add courses manually.',
        );
      } else {
        setStep('review');
      }
    } catch (err) {
      console.error('Bulk course extraction failed:', err);
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to extract courses right now. Please try again.',
      );
    } finally {
      setParsing(false);
    }
  };

  const updateCourse = (idx: number, patch: Partial<ParsedCourseDraft>) => {
    setDrafts((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  };

  const updateTopic = (cIdx: number, tIdx: number, patch: Partial<ParsedTopicDraft>) => {
    setDrafts((prev) =>
      prev.map((c, i) =>
        i !== cIdx
          ? c
          : {
              ...c,
              topics: c.topics.map((t, j) => (j === tIdx ? { ...t, ...patch } : t)),
            },
      ),
    );
  };

  const handleMoveTopic = (cIdx: number, tIdx: number, dir: -1 | 1) => {
    setDrafts((prev) =>
      prev.map((c, i) =>
        i !== cIdx ? c : { ...c, topics: reorderTopicDrafts(c.topics, tIdx, tIdx + dir) },
      ),
    );
  };

  const handleAddTopic = (cIdx: number) => {
    setDrafts((prev) =>
      prev.map((c, i) =>
        i !== cIdx
          ? c
          : {
              ...c,
              topics: [
                ...c.topics,
                {
                  id: `top_new_${Date.now().toString(36)}`,
                  title: '',
                  numbering: '',
                  subtopics: [],
                  confidence: 'high',
                  reviewRequired: false,
                },
              ],
            },
      ),
    );
  };

  const handleRemoveTopic = (cIdx: number, tIdx: number) => {
    setDrafts((prev) =>
      prev.map((c, i) =>
        i !== cIdx ? c : { ...c, topics: c.topics.filter((_, j) => j !== tIdx) },
      ),
    );
  };

  const handleSplitCourse = (cIdx: number, tIdx: number) => {
    setDrafts((prev) => {
      const target = prev[cIdx];
      if (!target || target.topics.length < 2) return prev;
      const [first, second] = splitCourseDraftAtTopic(target, tIdx);
      return [...prev.slice(0, cIdx), first, second, ...prev.slice(cIdx + 1)];
    });
  };

  const handleAddEmptyCourse = () => {
    setDrafts((prev) => [
      ...prev,
      {
        id: `crs_manual_${Date.now().toString(36)}`,
        code: '',
        title: '',
        creditUnits: null,
        description: '',
        lecturerOrClass: '',
        topics: [],
        confidence: 'high',
        reviewRequired: false,
        reviewNotes: [],
        duplicateMatchCourseId: null,
        duplicateAction: 'create_new',
      },
    ]);
    setStep('review');
  };

  const handleConfirmImport = async () => {
    setErrorMsg(null);
    const check = validateCourseDraftsForImport(drafts);
    if (!check.valid) {
      setErrorMsg(check.errors[0] ?? 'Please review the highlighted course fields before saving.');
      return;
    }
    setSaving(true);
    try {
      const result = await commitBulkCourseImport({
        userId,
        semesterId,
        drafts,
        originalText: rawText,
        model: modelUsed,
        warnings,
      });
      await onImported(result);
    } catch (err) {
      console.error('Bulk import commit failed:', err);
      setErrorMsg('Could not save your reviewed courses and topics. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 md:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--fc-border)] pb-3">
        <div>
          <h3 className="text-base font-semibold text-[var(--fc-ink)] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--fc-accent-text)]" />
            Paste My Courses and Topics
          </h3>
          <p className="text-xs text-[var(--fc-ink-muted)] mt-1 max-w-[70ch]">
            Paste multiple courses, course outlines, or copied syllabus text in one box. Missing credit units stay blank — nothing is invented or saved until you review and confirm.
          </p>
        </div>
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="text-xs font-medium text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] cursor-pointer"
          >
            Close
          </button>
        ) : null}
      </div>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}

      {step === 'paste' ? (
        <div className="space-y-4">
          <textarea
            rows={10}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={`Example:\nCSC 201 — Data Structures & Algorithms (3 Units)\nLecturer: Dr. Okafor\n1. Arrays and Linked Lists\n2. Stacks and Queues\n3. Trees and Graphs\n\nMTH 202 — Linear Algebra\nWeek 1: Vector Spaces\nWeek 2: Matrices and Determinants\n(Missing credit units will stay blank for your review.)`}
            className="w-full px-3.5 py-3 text-sm font-mono border border-[var(--fc-border-strong)] rounded-md leading-relaxed"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[var(--fc-ink-muted)] tabular-nums">
              {rawText.length.toLocaleString()} / 35,000 characters
            </span>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleAddEmptyCourse}
                className="px-3.5 py-2 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
              >
                Enter manually instead
              </button>
              <button
                type="button"
                disabled={parsing || rawText.trim().length < 10}
                onClick={() => void handleParse()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {parsing ? 'Extracting courses...' : 'Extract courses & topics'}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-medium text-[var(--fc-ink)]">
              Review before saving: <span className="tabular-nums">{drafts.length}</span> course(s) detected
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {rawText.trim() ? (
                <button
                  type="button"
                  onClick={() => setShowOriginal((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {showOriginal ? 'Hide original text' : 'View original text'}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setStep('paste')}
                className="px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
              >
                Back to paste
              </button>
              <button
                type="button"
                onClick={handleAddEmptyCourse}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add course
              </button>
            </div>
          </div>

          {showOriginal ? (
            <pre className="p-3.5 rounded-md bg-[var(--fc-canvas)] border border-[var(--fc-border)] text-xs font-mono text-[var(--fc-ink-secondary)] whitespace-pre-wrap max-h-56 overflow-y-auto">
              {rawText}
            </pre>
          ) : null}

          {warnings.length > 0 || unparsedExcerpt ? (
            <div className="p-3.5 rounded-md border border-[var(--fc-warn-border)] bg-[var(--fc-warn-bg)] text-xs text-[var(--fc-warn-ink)] space-y-1">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" /> Items flagged for review
              </p>
              {warnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
              {unparsedExcerpt ? (
                <p className="pt-1 font-mono text-[11px]">Unparsed text: {unparsedExcerpt}</p>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-4">
            {drafts.map((course, cIdx) => {
              const skipped = course.duplicateAction === 'skip_existing';
              return (
                <div
                  key={course.id}
                  className={`border rounded-lg p-4 space-y-3 ${
                    skipped
                      ? 'border-[var(--fc-border)] bg-[var(--fc-canvas)] opacity-70'
                      : course.reviewRequired
                        ? 'border-[var(--fc-warn-border)] bg-[#FFFDF5]'
                        : 'border-[var(--fc-border)] bg-[var(--fc-surface)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-[var(--fc-ink)]">Course #{cIdx + 1}</span>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-medium ${
                          course.confidence === 'high'
                            ? 'bg-[var(--fc-forest-bg)] border-[var(--fc-forest-border)] text-[var(--fc-forest-ink)]'
                            : course.confidence === 'medium'
                              ? 'bg-[var(--fc-warn-bg)] border-[var(--fc-warn-border)] text-[var(--fc-warn-ink)]'
                              : 'bg-[var(--fc-danger-bg)] border-[var(--fc-danger-border)] text-[var(--fc-danger-ink)]'
                        }`}
                      >
                        {course.confidence} confidence
                      </span>
                      {course.reviewRequired ? (
                        <span className="text-[var(--fc-warn-ink)] font-medium">Review required</span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== cIdx))}
                      className="inline-flex items-center gap-1 text-xs text-[var(--fc-danger-ink)] hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  </div>

                  {course.duplicateMatchReason ? (
                    <div className="p-2.5 rounded border border-[var(--fc-border-strong)] bg-[var(--fc-surface-tint)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fc-accent-text)]">
                      <span>{course.duplicateMatchReason}</span>
                      <select
                        value={course.duplicateAction ?? 'update_existing'}
                        onChange={(e) =>
                          updateCourse(cIdx, { duplicateAction: e.target.value as CourseDuplicateAction })
                        }
                        className="px-2 py-1 border border-[#93C5FD] rounded bg-[var(--fc-surface)] text-xs text-[var(--fc-ink)]"
                      >
                        {course.duplicateMatchCourseId ? (
                          <option value="update_existing">Update existing course</option>
                        ) : null}
                        <option value="skip_existing">Skip (keep existing)</option>
                        <option value="create_duplicate">Create as separate course</option>
                        {!course.duplicateMatchCourseId ? (
                          <option value="create_new">Create as new course</option>
                        ) : null}
                      </select>
                    </div>
                  ) : null}

                  {course.reviewNotes.length > 0 ? (
                    <ul className="text-[11px] text-[var(--fc-warn-ink)] space-y-0.5 pl-4 list-disc">
                      {course.reviewNotes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  ) : null}

                  <div className="grid sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Course code *</label>
                      <input
                        value={course.code}
                        onChange={(e) => updateCourse(cIdx, { code: e.target.value.toUpperCase() })}
                        placeholder="e.g. CSC 201"
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                      />
                    </div>
                    <div className="sm:col-span-6">
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Course title *</label>
                      <input
                        value={course.title}
                        onChange={(e) => updateCourse(cIdx, { title: e.target.value })}
                        placeholder="Course title"
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Credit units (optional)</label>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        step={0.5}
                        value={course.creditUnits === null ? '' : String(course.creditUnits)}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          updateCourse(cIdx, { creditUnits: raw === '' ? null : Number(raw) });
                        }}
                        placeholder="Unspecified"
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)] tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Lecturer / class info (optional)</label>
                      <input
                        value={course.lecturerOrClass}
                        onChange={(e) => updateCourse(cIdx, { lecturerOrClass: e.target.value })}
                        placeholder="e.g. Dr. Okafor · Mon/Wed"
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--fc-ink-muted)] mb-1">Description (optional)</label>
                      <input
                        value={course.description}
                        onChange={(e) => updateCourse(cIdx, { description: e.target.value })}
                        placeholder="Short course overview"
                        className="w-full px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                      />
                    </div>
                  </div>

                  {/* Nested Topics Editor */}
                  <div className="pt-2 border-t border-[var(--fc-border)] space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-medium text-[var(--fc-ink)]">
                        Topics ({course.topics.length})
                      </p>
                      <button
                        type="button"
                        onClick={() => handleAddTopic(cIdx)}
                        className="inline-flex items-center gap-1 text-xs text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Add topic
                      </button>
                    </div>
                    {course.topics.length === 0 ? (
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">No topics attached yet. You can add them now or later.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {course.topics.map((topic, tIdx) => (
                          <div key={topic.id} className="grid sm:grid-cols-12 gap-1.5 items-center bg-[var(--fc-surface-muted)] border border-[var(--fc-border)] rounded p-2">
                            <input
                              value={topic.numbering ?? ''}
                              onChange={(e) => updateTopic(cIdx, tIdx, { numbering: e.target.value })}
                              placeholder="#"
                              className="sm:col-span-2 px-2 py-1 text-[11px] font-mono border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                            />
                            <input
                              value={topic.title}
                              onChange={(e) => updateTopic(cIdx, tIdx, { title: e.target.value })}
                              placeholder="Topic title"
                              className="sm:col-span-5 px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                            />
                            <input
                              value={topic.subtopics.join('; ')}
                              onChange={(e) =>
                                updateTopic(cIdx, tIdx, {
                                  subtopics: e.target.value
                                    .split(';')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                })
                              }
                              placeholder="Subtopics (; separated)"
                              className="sm:col-span-3 px-2 py-1 text-[11px] border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                            />
                            <div className="sm:col-span-2 flex items-center justify-end gap-1">
                              <button
                                type="button"
                                title="Move up"
                                disabled={tIdx === 0}
                                onClick={() => handleMoveTopic(cIdx, tIdx, -1)}
                                className="p-1 text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Move down"
                                disabled={tIdx === course.topics.length - 1}
                                onClick={() => handleMoveTopic(cIdx, tIdx, 1)}
                                className="p-1 text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              {tIdx > 0 ? (
                                <button
                                  type="button"
                                  title="Split into a new course starting at this topic"
                                  onClick={() => handleSplitCourse(cIdx, tIdx)}
                                  className="p-1 text-[var(--fc-accent-text)] hover:text-[var(--fc-ink)] cursor-pointer"
                                >
                                  <Scissors className="w-3.5 h-3.5" />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                title="Remove topic"
                                onClick={() => handleRemoveTopic(cIdx, tIdx)}
                                className="p-1 text-[var(--fc-danger-ink)] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--fc-border)]">
            <p className="text-[11px] text-[var(--fc-ink-muted)]">
              Course registration provides academic context only and never awards competency mastery or exam scores.
            </p>
            <button
              type="button"
              disabled={saving || drafts.length === 0}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {saving ? 'Saving courses...' : 'Confirm & save courses'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
