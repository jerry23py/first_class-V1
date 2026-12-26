import { useCallback, useEffect, useState } from 'react';
import {
  canStudentTransitionSubmission,
  normalizeMultiSelectAnswer,
  scoreQuizAttempt,
  validateWorksheetSubmission,
} from '../../domain/assessmentEngine.ts';
import { isSafeHttpUrl } from '../../domain/engine.ts';
import {
  listCohortActivities,
  listEvaluationsForStudent,
  listMyQuizAttempts,
  listMySubmissions,
  listMyWorksheetResponses,
  saveStudentSubmission,
  saveWorksheetResponse,
  submitQuizAttempt,
} from '../../services/assessmentService.ts';
import {
  ACTIVITY_TYPE_LABELS,
  ActivityType,
  MASTERY_LABELS,
  SUBMISSION_STATUS_LABELS,
  SubmissionStatus,
  type AssignmentSubmission,
  type LearningActivity,
  type QuizAttempt,
  type RubricEvaluation,
  type UserProfile,
  type WorksheetResponse,
} from '../../types/domain.ts';

interface StudentActivitiesPanelProps {
  user: UserProfile;
  cohortId: string;
  weekId: string;
  moduleIdFilter?: string | null;
  heading?: string;
  minPassPct?: number | null;
  onMasteryUpdated?: () => Promise<void>;
  onProgressionChanged?: () => Promise<void>;
}

export function StudentActivitiesPanel({
  user,
  cohortId,
  weekId,
  moduleIdFilter,
  heading = 'Activities & Assessment',
  minPassPct,
  onProgressionChanged,
}: StudentActivitiesPanelProps) {
  const [activities, setActivities] = useState<LearningActivity[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);
  const [worksheets, setWorksheets] = useState<WorksheetResponse[]>([]);
  const [quizAttempts, setQuizAttempts] = useState<QuizAttempt[]>([]);
  const [evaluations, setEvaluations] = useState<RubricEvaluation[]>([]);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Local input drafts
  const [subDrafts, setSubDrafts] = useState<Record<string, { text: string; url: string }>>({});
  const [wsDrafts, setWsDrafts] = useState<Record<string, Record<string, string | boolean | number>>>({});
  const [quizDrafts, setQuizDrafts] = useState<Record<string, Record<string, string>>>({});

  const loadAll = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [acts, subs, wss, qas, evals] = await Promise.all([
        listCohortActivities(cohortId, false),
        listMySubmissions(user.uid, cohortId),
        listMyWorksheetResponses(user.uid, cohortId),
        listMyQuizAttempts(user.uid, cohortId),
        listEvaluationsForStudent(user.uid),
      ]);
      const weekActs = acts.filter((a) => {
        if (a.weekId !== weekId) return false;
        if (moduleIdFilter === '__unassigned__') return !a.moduleId;
        if (typeof moduleIdFilter === 'string' && moduleIdFilter.length > 0) {
          return a.moduleId === moduleIdFilter;
        }
        return true;
      });
      setActivities(weekActs);
      setSubmissions(subs);
      setWorksheets(wss);
      setQuizAttempts(qas);
      setEvaluations(evals);

      setSubDrafts((prev) => {
        const next = { ...prev };
        for (const s of subs) {
          if (!next[s.activityId]) {
            next[s.activityId] = { text: s.textResponse, url: s.artifactUrl };
          }
        }
        return next;
      });
      setWsDrafts((prev) => {
        const next = { ...prev };
        for (const w of wss) {
          if (!next[w.activityId]) {
            next[w.activityId] = { ...w.answers };
          }
        }
        return next;
      });
    } catch (err) {
      console.error('Failed to load student activities:', err);
      setErrorMsg('Unable to load assignments and assessments for this week.');
    }
  }, [cohortId, user.uid, weekId, moduleIdFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveSubmission = async (
    act: LearningActivity,
    targetStatus: 'draft' | 'submitted' | 'resubmitted',
  ) => {
    const draft = subDrafts[act.id] ?? { text: '', url: '' };
    if (draft.url.trim() && !isSafeHttpUrl(draft.url.trim())) {
      setErrorMsg('Artifact URL must start with https:// or http://.');
      return;
    }
    if (targetStatus !== 'draft' && draft.text.trim().length < 5 && !draft.url.trim()) {
      setErrorMsg('Provide a written response or safe artifact link before submitting.');
      return;
    }

    setBusyId(act.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await saveStudentSubmission({
        cohortId,
        activityId: act.id,
        weekId: act.weekId,
        userId: user.uid,
        studentName: user.displayName,
        textResponse: draft.text,
        artifactUrl: draft.url,
        contentVersion: act.contentVersion,
        targetStatus,
      });
      await loadAll();
      setNoticeMsg(
        targetStatus === 'draft'
          ? 'Assignment draft saved.'
          : 'Submission recorded with immutable history. Mastery remains separate until assessor evaluation.',
      );
    } catch (err) {
      console.error('Submission failed:', err);
      setErrorMsg('Could not save your assignment submission.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveWorksheet = async (act: LearningActivity, status: 'draft' | 'submitted') => {
    const answers = wsDrafts[act.id] ?? {};
    if (status === 'submitted') {
      const check = validateWorksheetSubmission(act.worksheetFields ?? [], answers);
      if (!check.valid) {
        setErrorMsg(`Complete required fields first: ${check.missingLabels.join(', ')}.`);
        return;
      }
    }
    setBusyId(act.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await saveWorksheetResponse({
        cohortId,
        activityId: act.id,
        weekId: act.weekId,
        userId: user.uid,
        status,
        answers,
        contentVersion: act.contentVersion,
      });
      await loadAll();
      setNoticeMsg(status === 'draft' ? 'Worksheet draft saved.' : 'Worksheet submitted separately from competency mastery.');
    } catch (err) {
      console.error('Worksheet save failed:', err);
      setErrorMsg('Could not save worksheet response.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitQuiz = async (act: LearningActivity) => {
    const existingAttempts = quizAttempts.filter((a) => a.activityId === act.id);
    if (existingAttempts.length >= act.maxAttempts) {
      setErrorMsg('Maximum quiz attempts reached.');
      return;
    }
    const answers = quizDrafts[act.id] ?? {};
    setBusyId(act.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await submitQuizAttempt({
        activity: act,
        userId: user.uid,
        attemptNumber: existingAttempts.length + 1,
        answers,
      });
      await loadAll();
      if (onProgressionChanged) {
        await onProgressionChanged();
      }
      setNoticeMsg(
        res.requiresManualReview
          ? `Quiz attempt saved (objective score ${res.autoScore}/${res.maxScore}; short answers pending manual review).`
          : `Quiz attempt saved: ${res.autoScore}/${res.maxScore} (${res.passed ? 'Passed — next eligible week unlocked!' : 'Below passing threshold — review feedback and retry if attempts remain.'}). Competency mastery remains separate until rubric verification.`,
      );
    } catch (err) {
      console.error('Quiz attempt failed:', err);
      setErrorMsg('Could not record quiz attempt.');
    } finally {
      setBusyId(null);
    }
  };

  if (activities.length === 0) {
    return null;
  }

  return (
    <section className="space-y-4">
      {heading ? (
        <h3 className="text-base font-semibold text-[var(--fc-accent-text)] border-b border-[var(--fc-border)] pb-2">
          {heading}
        </h3>
      ) : null}

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}
      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)]">
          {noticeMsg}
        </div>
      ) : null}

      {activities.map((act) => {
        if (act.activityType === ActivityType.ASSIGNMENT) {
          const existing = submissions.find((s) => s.activityId === act.id);
          const currentStatus: SubmissionStatus = existing?.status ?? SubmissionStatus.NOT_SUBMITTED;
          const draft = subDrafts[act.id] ?? { text: '', url: '' };
          const evalRecord = evaluations.find((e) => e.activityId === act.id);
          const canSubmit = canStudentTransitionSubmission(
            currentStatus,
            SubmissionStatus.SUBMITTED,
            act.allowResubmission,
          );
          const canResubmit = canStudentTransitionSubmission(
            currentStatus,
            SubmissionStatus.RESUBMITTED,
            act.allowResubmission,
          );

          return (
            <article key={act.id} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-xs text-[var(--fc-ink-muted)]">
                  {ACTIVITY_TYPE_LABELS[act.activityType]} · {SUBMISSION_STATUS_LABELS[currentStatus]}
                  {existing ? ` · Attempt ${existing.attemptNumber}` : ''}
                </p>
                {act.dueAt ? (
                  <p className="text-xs text-[var(--fc-ink-muted)] tabular-nums">Due {act.dueAt}</p>
                ) : null}
              </div>
              <h4 className="text-lg font-semibold text-[var(--fc-ink)]">{act.title}</h4>
              <p className="text-sm text-[var(--fc-ink)] leading-relaxed whitespace-pre-line">{act.instructions}</p>

              {/* Feedback & rubric result (AT-08) */}
              {evalRecord ? (
                <div className="p-4 border border-[var(--fc-border)] rounded-md bg-[var(--fc-canvas)] space-y-2">
                  <p className="text-xs font-semibold text-[var(--fc-ink)] tabular-nums">
                    Assessor evaluation: {evalRecord.totalScore}/{evalRecord.maxScore} · Mastery: {MASTERY_LABELS[evalRecord.masteryStatus]}
                  </p>
                  <p className="text-sm text-[var(--fc-ink)]">{evalRecord.feedback}</p>
                </div>
              ) : null}

              {(canSubmit || canResubmit) ? (
                <div className="space-y-3 pt-2 border-t border-[var(--fc-border)]">
                  <textarea
                    rows={4}
                    value={draft.text}
                    onChange={(e) =>
                      setSubDrafts((prev) => ({
                        ...prev,
                        [act.id]: { ...draft, text: e.target.value },
                      }))
                    }
                    placeholder="Write your assignment response here..."
                    className="w-full px-3.5 py-2.5 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                  <input
                    type="url"
                    value={draft.url}
                    onChange={(e) =>
                      setSubDrafts((prev) => ({
                        ...prev,
                        [act.id]: { ...draft, url: e.target.value },
                      }))
                    }
                    placeholder="Optional supporting link (https://...)"
                    className="w-full px-3.5 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    {canSubmit ? (
                      <>
                        <button
                          type="button"
                          disabled={busyId === act.id}
                          onClick={() => void handleSaveSubmission(act, 'draft')}
                          className="px-4 py-2 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                        >
                          Save draft
                        </button>
                        <button
                          type="button"
                          disabled={busyId === act.id}
                          onClick={() => void handleSaveSubmission(act, 'submitted')}
                          className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                        >
                          Submit assignment
                        </button>
                      </>
                    ) : null}
                    {canResubmit ? (
                      <button
                        type="button"
                        disabled={busyId === act.id}
                        onClick={() => void handleSaveSubmission(act, 'resubmitted')}
                        className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                      >
                        Resubmit revision
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <p className="text-xs text-[var(--fc-ink-muted)]">
                Submitting an assignment records evidence for review; it never alone proves Demonstrated mastery.
              </p>
            </article>
          );
        }

        if (act.activityType === ActivityType.INTERACTIVE_WORKSHEET) {
          const existingWs = worksheets.find((w) => w.activityId === act.id);
          const answers = wsDrafts[act.id] ?? {};
          return (
            <article key={act.id} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
              <p className="text-xs text-[var(--fc-ink-muted)]">
                {ACTIVITY_TYPE_LABELS[act.activityType]} · {existingWs?.status === 'submitted' ? 'Submitted' : existingWs?.status === 'draft' ? 'Draft saved' : 'Not started'}
              </p>
              <h4 className="text-lg font-semibold text-[var(--fc-ink)]">{act.title}</h4>
              <p className="text-sm text-[var(--fc-ink-secondary)]">{act.instructions}</p>
              <div className="space-y-4 pt-2">
                {(act.worksheetFields ?? []).map((field) => (
                  <div key={field.id}>
                    <label className="block text-xs font-medium text-[var(--fc-ink)] mb-1">
                      {field.label} {field.required ? '*' : ''}
                    </label>
                    {field.fieldType === 'long_text' ? (
                      <textarea
                        rows={3}
                        value={String(answers[field.id] ?? '')}
                        onChange={(e) =>
                          setWsDrafts((prev) => ({
                            ...prev,
                            [act.id]: { ...answers, [field.id]: e.target.value },
                          }))
                        }
                        className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                      />
                    ) : field.fieldType === 'rating' ? (
                      <select
                        value={Number(answers[field.id] ?? 0)}
                        onChange={(e) =>
                          setWsDrafts((prev) => ({
                            ...prev,
                            [act.id]: { ...answers, [field.id]: Number(e.target.value) },
                          }))
                        }
                        className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] tabular-nums"
                      >
                        <option value={0}>Select rating (1–5)</option>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    ) : field.fieldType === 'checkbox' ? (
                      <label className="inline-flex items-center gap-2 text-sm text-[var(--fc-ink)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(answers[field.id])}
                          onChange={(e) =>
                            setWsDrafts((prev) => ({
                              ...prev,
                              [act.id]: { ...answers, [field.id]: e.target.checked },
                            }))
                          }
                        />
                        Confirm
                      </label>
                    ) : (
                      <input
                        value={String(answers[field.id] ?? '')}
                        onChange={(e) =>
                          setWsDrafts((prev) => ({
                            ...prev,
                            [act.id]: { ...answers, [field.id]: e.target.value },
                          }))
                        }
                        className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                      />
                    )}
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={busyId === act.id}
                  onClick={() => void handleSaveWorksheet(act, 'draft')}
                  className="px-4 py-2 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                >
                  Save draft
                </button>
                <button
                  type="button"
                  disabled={busyId === act.id}
                  onClick={() => void handleSaveWorksheet(act, 'submitted')}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                >
                  Submit worksheet
                </button>
              </div>
            </article>
          );
        }

        // QUIZ
        const myAttempts = quizAttempts
          .filter((q) => q.activityId === act.id)
          .sort((a, b) => b.attemptNumber - a.attemptNumber);
        const latest = myAttempts[0];
        const latestReview = latest
          ? scoreQuizAttempt(act.quizQuestions ?? [], latest.answers ?? {}, act.passScore ?? 1)
          : null;
        const qDraft = quizDrafts[act.id] ?? {};
        const remaining = Math.max(0, act.maxAttempts - myAttempts.length);
        const effectivePassPct = minPassPct ?? null;

        return (
          <article key={act.id} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs text-[var(--fc-ink-muted)] tabular-nums">
                {ACTIVITY_TYPE_LABELS[act.activityType]} · {myAttempts.length}/{act.maxAttempts} attempts used
                {effectivePassPct != null ? ` · Min pass: ${effectivePassPct}%` : ''}
              </p>
              {latest ? (
                <p
                  className={`text-xs font-medium tabular-nums ${
                    latest.requiresManualReview
                      ? 'text-[var(--fc-warn-ink)]'
                      : latest.passed
                        ? 'text-[var(--fc-forest-ink)]'
                        : 'text-[var(--fc-danger-ink)]'
                  }`}
                >
                  Latest: {latest.autoScore}/{latest.maxScore} ({Math.round((latest.autoScore / Math.max(1, latest.maxScore)) * 100)}%)
                  {latest.requiresManualReview ? ' · Awaiting manual review' : latest.passed ? ' · Passed' : ' · Not passed'}
                </p>
              ) : null}
            </div>
            <h4 className="text-lg font-semibold text-[var(--fc-ink)]">{act.title}</h4>
            <p className="text-sm text-[var(--fc-ink-secondary)]">{act.instructions}</p>

            <div className="space-y-4 pt-2">
              {(act.quizQuestions ?? []).map((q, idx) => {
                const qFeedback = latestReview?.perQuestion.find((pq) => pq.questionId === q.id);
                const selectedMulti =
                  q.questionType === 'multiple_select'
                    ? normalizeMultiSelectAnswer(qDraft[q.id] ?? '')
                    : [];

                return (
                  <div key={q.id} className="p-4 border border-[var(--fc-border)] rounded-md space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-medium text-[var(--fc-ink)]">
                        {idx + 1}. {q.prompt}{' '}
                        <span className="text-xs text-[var(--fc-ink-muted)] font-normal tabular-nums">
                          ({q.points} pt{q.questionType === 'multiple_select' ? ' · select all that apply' : ''})
                        </span>
                      </p>
                      {qFeedback ? (
                        <span
                          className={`text-[11px] font-medium ${
                            qFeedback.correct === null
                              ? 'text-[var(--fc-warn-ink)]'
                              : qFeedback.correct
                                ? 'text-[var(--fc-forest-ink)]'
                                : 'text-[var(--fc-danger-ink)]'
                          }`}
                        >
                          {qFeedback.correct === null
                            ? 'Manual review'
                            : qFeedback.correct
                              ? `Correct (+${qFeedback.earnedPoints})`
                              : 'Incorrect'}
                        </span>
                      ) : null}
                    </div>

                    {q.questionType === 'short_answer' ? (
                      <input
                        value={qDraft[q.id] ?? ''}
                        onChange={(e) =>
                          setQuizDrafts((prev) => ({
                            ...prev,
                            [act.id]: { ...qDraft, [q.id]: e.target.value },
                          }))
                        }
                        placeholder="Write your short answer..."
                        className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                      />
                    ) : q.questionType === 'multiple_select' ? (
                      <div className="space-y-1.5">
                        {(q.options ?? []).map((opt) => {
                          const normOpt = opt.trim().toLowerCase().replace(/\s+/g, ' ');
                          const checked = selectedMulti.includes(normOpt);
                          return (
                            <label key={opt} className="flex items-center gap-2 text-sm text-[var(--fc-ink)] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const nextSet = new Set(selectedMulti);
                                  if (checked) nextSet.delete(normOpt);
                                  else nextSet.add(normOpt);
                                  setQuizDrafts((prev) => ({
                                    ...prev,
                                    [act.id]: { ...qDraft, [q.id]: JSON.stringify(Array.from(nextSet)) },
                                  }));
                                }}
                              />
                              {opt}
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {(q.options ?? ['True', 'False']).map((opt) => (
                          <label key={opt} className="flex items-center gap-2 text-sm text-[var(--fc-ink)] cursor-pointer">
                            <input
                              type="radio"
                              name={`${act.id}_${q.id}`}
                              checked={qDraft[q.id] === opt}
                              onChange={() =>
                                setQuizDrafts((prev) => ({
                                  ...prev,
                                  [act.id]: { ...qDraft, [q.id]: opt },
                                }))
                              }
                            />
                            {opt}
                          </label>
                        ))}
                      </div>
                    )}

                    {qFeedback && qFeedback.explanation ? (
                      <p className="text-xs text-[var(--fc-ink-secondary)] pt-1.5 border-t border-[#F1F3F6]">
                        Feedback: {qFeedback.explanation}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {myAttempts.length > 0 ? (
              <div className="pt-2 border-t border-[var(--fc-border)] space-y-1.5">
                <p className="text-xs font-medium text-[var(--fc-ink-muted)]">Attempt history (all attempts preserved)</p>
                <div className="flex flex-wrap gap-2">
                  {myAttempts.map((attempt) => (
                    <span
                      key={attempt.id}
                      className={`text-[11px] font-mono px-2.5 py-1 rounded border tabular-nums ${
                        attempt.requiresManualReview
                          ? 'bg-[var(--fc-warn-bg)] border-[var(--fc-warn-border)] text-[var(--fc-warn-ink)]'
                          : attempt.passed
                            ? 'bg-[var(--fc-forest-bg)] border-[var(--fc-forest-border)] text-[var(--fc-forest-ink)]'
                            : 'bg-[var(--fc-danger-bg)] border-[var(--fc-danger-border)] text-[var(--fc-danger-ink)]'
                      }`}
                    >
                      #{attempt.attemptNumber}: {attempt.autoScore}/{attempt.maxScore}{' '}
                      {attempt.requiresManualReview ? 'Pending' : attempt.passed ? 'Passed' : 'Failed'}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[var(--fc-ink-muted)]">
                Quiz scores govern week progression only and never mark competency mastery as Demonstrated.
              </p>
              <button
                type="button"
                disabled={busyId === act.id || remaining === 0}
                onClick={() => void handleSubmitQuiz(act)}
                className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
              >
                {remaining === 0 ? 'No attempts remaining' : myAttempts.length > 0 ? 'Retry quiz attempt' : 'Submit quiz attempt'}
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
