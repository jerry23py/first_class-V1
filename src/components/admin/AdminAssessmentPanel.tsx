import { useCallback, useEffect, useMemo, useState } from 'react';
import { History, Plus, X } from 'lucide-react';
import {
  computeRubricMaxScore,
  computeRubricTotals,
} from '../../domain/assessmentEngine.ts';
import { resolveWeekModules } from '../../domain/progressionEngine.ts';
import {
  createCohortActivity,
  createRubric,
  listCohortActivities,
  listRubrics,
  listSubmissionHistory,
  listSubmissionsForCohort,
  markSubmissionUnderReview,
  submitRubricEvaluation,
  toggleActivityPublish,
} from '../../services/assessmentService.ts';
import { listDeliveredWeeksForCohort } from '../../services/firestoreService.ts';
import {
  ACTIVITY_TYPE_LABELS,
  ActivityType,
  MASTERY_LABELS,
  MasteryStatus,
  SUBMISSION_STATUS_LABELS,
  SubmissionStatus,
  type AssignmentSubmission,
  type Cohort,
  type DeliveredWeek,
  type EvaluationOutcome,
  type LearningActivity,
  type QuizQuestion,
  type QuizQuestionType,
  type Rubric,
  type RubricCriterion,
  type SubmissionHistoryEntry,
  type UserProfile,
  type WorksheetField,
  type WorksheetFieldType,
} from '../../types/domain.ts';

interface AdminAssessmentPanelProps {
  actor: UserProfile;
  cohorts: Cohort[];
}

export function AdminAssessmentPanel({ actor, cohorts }: AdminAssessmentPanelProps) {
  const [subTab, setSubTab] = useState<'activities' | 'rubrics' | 'review'>('activities');
  const [selectedCohortId, setSelectedCohortId] = useState(cohorts[0]?.id ?? '');
  const [weeks, setWeeks] = useState<DeliveredWeek[]>([]);
  const [rubrics, setRubrics] = useState<Rubric[]>([]);
  const [activities, setActivities] = useState<LearningActivity[]>([]);
  const [submissions, setSubmissions] = useState<AssignmentSubmission[]>([]);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Rubric builder state
  const [rubricForm, setRubricForm] = useState({
    title: '',
    description: '',
    competencyCode: 'comp_baseline_clarity',
    passScore: 7,
  });
  const [criteria, setCriteria] = useState<RubricCriterion[]>([
    {
      id: 'crit_clarity',
      title: 'Clarity & structure',
      description: 'Clear reasoning and structured evidence.',
      maxPoints: 5,
      levels: [
        { label: 'Not yet demonstrated', points: 1, descriptor: 'Missing key structure.' },
        { label: 'Developing', points: 3, descriptor: 'Partially structured.' },
        { label: 'Demonstrated', points: 5, descriptor: 'Complete, coherent evidence.' },
      ],
    },
    {
      id: 'crit_application',
      title: 'Practical application',
      description: 'Concrete application to real academic work.',
      maxPoints: 5,
      levels: [
        { label: 'Not yet demonstrated', points: 1, descriptor: 'Abstract only.' },
        { label: 'Developing', points: 3, descriptor: 'Partial application.' },
        { label: 'Demonstrated', points: 5, descriptor: 'Specific and actionable.' },
      ],
    },
  ]);

  // Activity builder state
  const [actForm, setActForm] = useState({
    weekId: '',
    moduleId: '',
    activityType: ActivityType.ASSIGNMENT as ActivityType,
    title: '',
    instructions: '',
    purpose: '',
    competencyCode: 'comp_baseline_clarity',
    rubricId: '',
    dueAt: '',
    maxAttempts: 3,
    passScore: 1,
    allowResubmission: true,
    isPublished: true,
  });
  const [worksheetFields, setWorksheetFields] = useState<WorksheetField[]>([
    { id: 'f_goal', label: 'Primary academic goal for this week', fieldType: 'short_text', required: true },
    { id: 'f_plan', label: 'Key study sessions planned', fieldType: 'long_text', required: true },
    { id: 'f_confidence', label: 'Self-reported readiness rating (1–5)', fieldType: 'rating', required: true },
  ]);
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([
    {
      id: 'q_1',
      prompt: 'Does completing a video lesson alone mark a competency as Demonstrated?',
      questionType: 'true_false',
      options: ['True', 'False'],
      correctAnswer: 'False',
      explanation: 'Competency mastery requires separate rubric-verified assessment evidence.',
      points: 1,
    },
  ]);

  // Evaluation modal state
  const [activeSub, setActiveSub] = useState<AssignmentSubmission | null>(null);
  const [subHistory, setSubHistory] = useState<SubmissionHistoryEntry[]>([]);
  const [evalScores, setEvalScores] = useState<Record<string, { score: number; note: string }>>({});
  const [evalOutcome, setEvalOutcome] = useState<EvaluationOutcome>(SubmissionStatus.ACCEPTED);
  const [evalFeedback, setEvalFeedback] = useState('');
  const [evalMastery, setEvalMastery] = useState<MasteryStatus>(MasteryStatus.DEVELOPING);

  const loadData = useCallback(async () => {
    setErrorMsg(null);
    try {
      const rubs = await listRubrics(true);
      setRubrics(rubs);
      if (selectedCohortId) {
        const [dwks, acts, subs] = await Promise.all([
          listDeliveredWeeksForCohort(selectedCohortId, true),
          listCohortActivities(selectedCohortId, true),
          listSubmissionsForCohort(selectedCohortId),
        ]);
        setWeeks(dwks);
        setActivities(acts);
        setSubmissions(subs);
        if (dwks.length > 0) {
          setActForm((prev) => ({ ...prev, weekId: prev.weekId || dwks[0].weekId }));
        }
      }
    } catch (err) {
      console.error('Failed to load assessment workspace:', err);
      setErrorMsg('Unable to load assessment records. Check permissions and try again.');
    }
  }, [selectedCohortId]);

  useEffect(() => {
    if (!selectedCohortId && cohorts.length > 0) {
      setSelectedCohortId(cohorts[0].id);
    }
  }, [cohorts, selectedCohortId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeRubric = useMemo(() => {
    if (!activeSub) return null;
    const act = activities.find((a) => a.id === activeSub.activityId);
    return rubrics.find((r) => r.id === act?.rubricId) ?? rubrics[0] ?? null;
  }, [activeSub, activities, rubrics]);

  const handleCreateRubric = async (e: React.FormEvent) => {
    e.preventDefault();
    if (criteria.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await createRubric({
        title: rubricForm.title,
        description: rubricForm.description,
        competencyCode: rubricForm.competencyCode,
        passScore: Number(rubricForm.passScore),
        criteria,
        status: 'published',
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setRubricForm({ title: '', description: '', competencyCode: 'comp_baseline_clarity', passScore: 7 });
      await loadData();
      setNoticeMsg('Published reusable assessment rubric.');
    } catch (err) {
      console.error('Failed to create rubric:', err);
      setErrorMsg('Could not save rubric. Check field lengths and competency code format.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCohortId || !actForm.weekId) {
      setErrorMsg('Select a cohort and a week (publish at least one week first).');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await createCohortActivity({
        cohortId: selectedCohortId,
        weekId: actForm.weekId,
        moduleId: actForm.moduleId,
        activityType: actForm.activityType,
        title: actForm.title,
        instructions: actForm.instructions,
        purpose: actForm.purpose,
        competencyCode: actForm.competencyCode,
        rubricId: actForm.activityType === ActivityType.ASSIGNMENT ? actForm.rubricId : '',
        dueAt: actForm.dueAt,
        maxAttempts: Number(actForm.maxAttempts) || 1,
        passScore: actForm.activityType === ActivityType.QUIZ ? Number(actForm.passScore) || 0 : 0,
        allowResubmission: actForm.allowResubmission,
        worksheetFields: actForm.activityType === ActivityType.INTERACTIVE_WORKSHEET ? worksheetFields : [],
        quizQuestions: actForm.activityType === ActivityType.QUIZ ? quizQuestions : [],
        isPublished: actForm.isPublished,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      setActForm((prev) => ({ ...prev, title: '', instructions: '', purpose: '' }));
      await loadData();
      setNoticeMsg(`Created ${ACTIVITY_TYPE_LABELS[actForm.activityType]} activity.`);
    } catch (err) {
      console.error('Failed to create activity:', err);
      setErrorMsg('Could not create activity. Verify all fields are filled cleanly.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenEvaluation = async (sub: AssignmentSubmission) => {
    setActiveSub(sub);
    setEvalFeedback(sub.feedbackSummary ?? '');
    setEvalOutcome(SubmissionStatus.ACCEPTED);
    setEvalMastery(MasteryStatus.DEVELOPING);
    const act = activities.find((a) => a.id === sub.activityId);
    const rub = rubrics.find((r) => r.id === act?.rubricId) ?? rubrics[0];
    if (rub) {
      const initial: Record<string, { score: number; note: string }> = {};
      for (const c of rub.criteria) {
        initial[c.id] = { score: 0, note: '' };
      }
      setEvalScores(initial);
    }
    try {
      if (sub.status === SubmissionStatus.SUBMITTED || sub.status === SubmissionStatus.RESUBMITTED) {
        await markSubmissionUnderReview({ submissionId: sub.id, assessorUid: actor.uid });
      }
      const hist = await listSubmissionHistory(sub.id);
      setSubHistory(hist);
    } catch (err) {
      console.error('Failed to load submission history:', err);
    }
  };

  const handleSubmitEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSub || !activeRubric) {
      setErrorMsg('Create and publish at least one rubric before evaluating submissions.');
      return;
    }
    const { totalScore, maxScore, criteriaScores } = computeRubricTotals(
      activeRubric.criteria,
      evalScores,
    );
    setBusy(true);
    setErrorMsg(null);
    try {
      await submitRubricEvaluation({
        submission: activeSub,
        rubric: activeRubric,
        criteriaScores,
        totalScore,
        maxScore,
        outcome: evalOutcome,
        feedback: evalFeedback,
        masteryStatus: evalMastery,
        assessorUid: actor.uid,
        assessorEmail: actor.email,
      });
      setActiveSub(null);
      await loadData();
      setNoticeMsg(
        `Evaluation recorded (${totalScore}/${maxScore}). Competency mastery updated to ${MASTERY_LABELS[evalMastery]}.`,
      );
    } catch (err) {
      console.error('Failed to submit evaluation:', err);
      setErrorMsg('Could not save rubric evaluation.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActivity = async (act: LearningActivity) => {
    setBusy(true);
    try {
      await toggleActivityPublish({
        cohortId: act.cohortId,
        activityId: act.id,
        isPublished: !act.isPublished,
        actorUid: actor.uid,
        actorEmail: actor.email,
      });
      await loadData();
    } catch (err) {
      console.error('Failed to toggle activity:', err);
      setErrorMsg('Could not update activity visibility.');
    } finally {
      setBusy(false);
    }
  };

  const maxRubricPoints = computeRubricMaxScore(criteria);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[var(--fc-border)]">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[var(--fc-ink)]">Activities & Assessment</h1>
          <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
            Configure assignments, interactive worksheets, quizzes, reusable rubrics, and assessor-verified mastery evaluations.
          </p>
        </div>
        {cohorts.length > 0 ? (
          <div>
            <label className="block text-xs text-[var(--fc-ink-muted)] mb-1">Cohort</label>
            <select
              value={selectedCohortId}
              onChange={(e) => setSelectedCohortId(e.target.value)}
              className="px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] min-w-[220px]"
            >
              {cohorts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      {/* Sub-navigation segmented buttons */}
      <div className="inline-flex items-center gap-1 p-1 bg-[var(--fc-surface-tint)] rounded-lg">
        {(
          [
            { id: 'activities', label: 'Activities' },
            { id: 'rubrics', label: 'Rubrics' },
            { id: 'review', label: `Review Queue (${submissions.length})` },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubTab(item.id)}
            className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === item.id ? 'bg-[var(--fc-surface)] text-[var(--fc-ink)] shadow-sm' : 'text-[var(--fc-ink-secondary)] hover:text-[var(--fc-ink)]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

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

      {/* SUB-TAB 1: ACTIVITIES */}
      {subTab === 'activities' ? (
        <div className="space-y-6">
          <form onSubmit={(e) => void handleCreateActivity(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <h2 className="text-base font-semibold text-[var(--fc-ink)]">Create cohort activity</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Type</label>
                <select
                  value={actForm.activityType}
                  onChange={(e) => setActForm({ ...actForm, activityType: e.target.value as ActivityType })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                >
                  <option value={ActivityType.ASSIGNMENT}>Assignment</option>
                  <option value={ActivityType.INTERACTIVE_WORKSHEET}>Interactive worksheet</option>
                  <option value={ActivityType.QUIZ}>Quiz</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Linked week</label>
                <select
                  required
                  value={actForm.weekId}
                  onChange={(e) => setActForm({ ...actForm, weekId: e.target.value, moduleId: '' })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                >
                  {weeks.length === 0 ? (
                    <option value="">Publish a week first</option>
                  ) : (
                    weeks.map((w) => (
                      <option key={w.weekId} value={w.weekId}>
                        Week {w.weekNumber}: {w.title}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Linked module</label>
                <select
                  value={actForm.moduleId}
                  onChange={(e) => setActForm({ ...actForm, moduleId: e.target.value })}
                  disabled={!actForm.weekId}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] disabled:opacity-50"
                >
                  <option value="">Week-level / unassigned</option>
                  {resolveWeekModules(weeks.find((w) => w.weekId === actForm.weekId) ?? null).map((m, idx) => (
                    <option key={m.id} value={m.id}>
                      Module {idx + 1}: {m.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Competency code</label>
                <input
                  value={actForm.competencyCode}
                  onChange={(e) => setActForm({ ...actForm, competencyCode: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md font-mono"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Title</label>
                <input
                  required
                  value={actForm.title}
                  onChange={(e) => setActForm({ ...actForm, title: e.target.value })}
                  placeholder="Baseline Study System Audit"
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              {actForm.activityType === ActivityType.ASSIGNMENT ? (
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Rubric</label>
                  <select
                    value={actForm.rubricId}
                    onChange={(e) => setActForm({ ...actForm, rubricId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value="">Select rubric (optional)...</option>
                    {rubrics.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.title} ({r.maxScore} pts)
                      </option>
                    ))}
                  </select>
                </div>
              ) : actForm.activityType === ActivityType.QUIZ ? (
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Pass score (pts)</label>
                  <input
                    type="number"
                    min={0}
                    value={actForm.passScore}
                    onChange={(e) => setActForm({ ...actForm, passScore: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Due date (optional)</label>
                  <input
                    type="date"
                    value={actForm.dueAt}
                    onChange={(e) => setActForm({ ...actForm, dueAt: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Instructions</label>
              <textarea
                required
                rows={3}
                value={actForm.instructions}
                onChange={(e) => setActForm({ ...actForm, instructions: e.target.value })}
                placeholder="Explain what the student must produce and how evidence will be reviewed."
                className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
              />
            </div>

            {/* Worksheet Field Configurator */}
            {actForm.activityType === ActivityType.INTERACTIVE_WORKSHEET ? (
              <div className="pt-3 border-t border-[var(--fc-border)] space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[var(--fc-ink)]">Worksheet fields ({worksheetFields.length})</p>
                  <button
                    type="button"
                    onClick={() =>
                      setWorksheetFields((prev) => [
                        ...prev,
                        { id: `f_${Date.now().toString(36)}`, label: 'New field', fieldType: 'short_text', required: false },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add field
                  </button>
                </div>
                {worksheetFields.map((field, idx) => (
                  <div key={field.id} className="grid sm:grid-cols-12 gap-2 items-center">
                    <input
                      value={field.label}
                      onChange={(e) =>
                        setWorksheetFields((prev) => prev.map((f, i) => (i === idx ? { ...f, label: e.target.value } : f)))
                      }
                      className="sm:col-span-6 px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                    />
                    <select
                      value={field.fieldType}
                      onChange={(e) =>
                        setWorksheetFields((prev) =>
                          prev.map((f, i) => (i === idx ? { ...f, fieldType: e.target.value as WorksheetFieldType } : f)),
                        )
                      }
                      className="sm:col-span-3 px-2 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      <option value="short_text">Short text</option>
                      <option value="long_text">Long text</option>
                      <option value="rating">Rating (1–5)</option>
                      <option value="checkbox">Checkbox</option>
                    </select>
                    <label className="sm:col-span-2 inline-flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        checked={field.required}
                        onChange={(e) =>
                          setWorksheetFields((prev) =>
                            prev.map((f, i) => (i === idx ? { ...f, required: e.target.checked } : f)),
                          )
                        }
                      />
                      Required
                    </label>
                    <button
                      type="button"
                      onClick={() => setWorksheetFields((prev) => prev.filter((_, i) => i !== idx))}
                      className="sm:col-span-1 text-xs text-[var(--fc-danger-ink)] cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Quiz Question Configurator */}
            {actForm.activityType === ActivityType.QUIZ ? (
              <div className="pt-3 border-t border-[var(--fc-border)] space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[var(--fc-ink)]">Quiz questions ({quizQuestions.length})</p>
                  <button
                    type="button"
                    onClick={() =>
                      setQuizQuestions((prev) => [
                        ...prev,
                        {
                          id: `q_${Date.now().toString(36)}`,
                          prompt: 'New question prompt',
                          questionType: 'single_choice',
                          options: ['Option A', 'Option B', 'Option C'],
                          correctAnswer: 'Option A',
                          explanation: '',
                          points: 1,
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add question
                  </button>
                </div>
                {quizQuestions.map((q, idx) => (
                  <div key={q.id} className="p-3 border border-[var(--fc-border)] rounded-md space-y-2">
                    <div className="grid sm:grid-cols-12 gap-2">
                      <input
                        value={q.prompt}
                        onChange={(e) =>
                          setQuizQuestions((prev) => prev.map((it, i) => (i === idx ? { ...it, prompt: e.target.value } : it)))
                        }
                        className="sm:col-span-7 px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                      />
                      <select
                        value={q.questionType}
                        onChange={(e) =>
                          setQuizQuestions((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, questionType: e.target.value as QuizQuestionType } : it)),
                          )
                        }
                        className="sm:col-span-3 px-2 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                      >
                        <option value="single_choice">Single choice</option>
                        <option value="multiple_select">Multiple select</option>
                        <option value="true_false">True / False</option>
                        <option value="short_answer">Short answer</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        value={q.points}
                        onChange={(e) =>
                          setQuizQuestions((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, points: Number(e.target.value) } : it)),
                          )
                        }
                        className="sm:col-span-2 px-2 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                      />
                    </div>
                    {(q.questionType === 'single_choice' || q.questionType === 'multiple_select') ? (
                      <input
                        value={(q.options ?? []).join(', ')}
                        onChange={(e) =>
                          setQuizQuestions((prev) =>
                            prev.map((it, i) =>
                              i === idx
                                ? { ...it, options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) }
                                : it,
                            ),
                          )
                        }
                        placeholder="Options (comma-separated, e.g. Option A, Option B, Option C)"
                        className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                      />
                    ) : null}
                    {q.questionType === 'short_answer' ? (
                      <div className="grid sm:grid-cols-2 gap-2">
                        <input
                          value={(q.acceptableAnswers ?? []).join(', ')}
                          onChange={(e) =>
                            setQuizQuestions((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? {
                                      ...it,
                                      acceptableAnswers: e.target.value
                                        .split(',')
                                        .map((s) => s.trim())
                                        .filter(Boolean),
                                    }
                                  : it,
                              ),
                            )
                          }
                          placeholder="Acceptable answers (comma-separated; blank = manual review)"
                          className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                        />
                        <input
                          value={q.explanation ?? ''}
                          onChange={(e) =>
                            setQuizQuestions((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, explanation: e.target.value } : it)),
                            )
                          }
                          placeholder="Feedback explanation"
                          className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                        />
                      </div>
                    ) : (
                      <div className="grid sm:grid-cols-2 gap-2">
                        <input
                          value={q.correctAnswer ?? ''}
                          onChange={(e) =>
                            setQuizQuestions((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, correctAnswer: e.target.value } : it)),
                            )
                          }
                          placeholder={
                            q.questionType === 'multiple_select'
                              ? 'Expected answers (comma-separated, e.g. Option A, Option C)'
                              : 'Expected correct answer'
                          }
                          className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                        />
                        <input
                          value={q.explanation ?? ''}
                          onChange={(e) =>
                            setQuizQuestions((prev) =>
                              prev.map((it, i) => (i === idx ? { ...it, explanation: e.target.value } : it)),
                            )
                          }
                          placeholder="Feedback explanation"
                          className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <div className="flex flex-wrap items-center gap-5 text-xs text-[var(--fc-ink)]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={actForm.allowResubmission}
                    onChange={(e) => setActForm({ ...actForm, allowResubmission: e.target.checked })}
                  />
                  Allow resubmissions
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={actForm.isPublished}
                    onChange={(e) => setActForm({ ...actForm, isPublished: e.target.checked })}
                  />
                  Publish to cohort immediately
                </label>
              </div>
              <button
                type="submit"
                disabled={busy || weeks.length === 0}
                className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md disabled:opacity-50 cursor-pointer"
              >
                Create activity
              </button>
            </div>
          </form>

          {/* Activity list */}
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg divide-y divide-[var(--fc-border)]">
            {activities.length === 0 ? (
              <p className="p-8 text-sm text-[var(--fc-ink-muted)] text-center">No learning activities configured for this cohort yet.</p>
            ) : (
              activities.map((a) => {
                const wk = weeks.find((w) => w.weekId === a.weekId);
                const modLabel = a.moduleId && wk
                  ? resolveWeekModules(wk).find((m) => m.id === a.moduleId)?.title ?? a.moduleId
                  : null;
                return (
                <div key={a.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-[var(--fc-ink-muted)]">
                      {ACTIVITY_TYPE_LABELS[a.activityType]}
                      {wk ? ` · Week ${wk.weekNumber}` : ''}
                      {modLabel ? ` · ${modLabel}` : ''}
                      {` · Competency ${a.competencyCode || 'Unlinked'} · v${a.contentVersion}`}
                    </p>
                    <p className="text-sm font-medium text-[var(--fc-ink)] mt-0.5">{a.title}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`text-xs font-medium ${a.isPublished ? 'text-[var(--fc-forest-ink)]' : 'text-[var(--fc-warn-ink)]'}`}>
                      {a.isPublished ? 'Published' : 'Draft'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleToggleActivity(a)}
                      className="px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                    >
                      {a.isPublished ? 'Hide' : 'Publish'}
                    </button>
                  </div>
                </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 2: RUBRICS */}
      {subTab === 'rubrics' ? (
        <div className="space-y-6">
          <form onSubmit={(e) => void handleCreateRubric(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6 space-y-4">
            <h2 className="text-base font-semibold text-[var(--fc-ink)]">Build reusable rubric</h2>
            <div className="grid sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Rubric title</label>
                <input
                  required
                  value={rubricForm.title}
                  onChange={(e) => setRubricForm({ ...rubricForm, title: e.target.value })}
                  placeholder="Academic System Evidence Rubric"
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Competency code</label>
                <input
                  required
                  value={rubricForm.competencyCode}
                  onChange={(e) => setRubricForm({ ...rubricForm, competencyCode: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md font-mono"
                />
              </div>
            </div>
            <div className="grid sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Description</label>
                <input
                  value={rubricForm.description}
                  onChange={(e) => setRubricForm({ ...rubricForm, description: e.target.value })}
                  placeholder="Defines minimum evidence required before marking mastery."
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                  Pass score (of {maxRubricPoints})
                </label>
                <input
                  type="number"
                  min={0}
                  max={maxRubricPoints}
                  value={rubricForm.passScore}
                  onChange={(e) => setRubricForm({ ...rubricForm, passScore: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                />
              </div>
            </div>
            <div className="space-y-2 pt-2 border-t border-[var(--fc-border)]">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[var(--fc-ink)]">Criteria ({criteria.length})</p>
                <button
                  type="button"
                  onClick={() =>
                    setCriteria((prev) => [
                      ...prev,
                      {
                        id: `crit_${Date.now().toString(36)}`,
                        title: 'New criterion',
                        description: 'Evidence expectation',
                        maxPoints: 5,
                        levels: [
                          { label: 'Developing', points: 3, descriptor: 'Partial evidence.' },
                          { label: 'Demonstrated', points: 5, descriptor: 'Complete evidence.' },
                        ],
                      },
                    ])
                  }
                  className="text-xs font-medium text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                >
                  + Add criterion
                </button>
              </div>
              {criteria.map((c, idx) => (
                <div key={c.id} className="grid sm:grid-cols-12 gap-2 items-center">
                  <input
                    value={c.title}
                    onChange={(e) => setCriteria((prev) => prev.map((it, i) => (i === idx ? { ...it, title: e.target.value } : it)))}
                    className="sm:col-span-4 px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                  />
                  <input
                    value={c.description}
                    onChange={(e) => setCriteria((prev) => prev.map((it, i) => (i === idx ? { ...it, description: e.target.value } : it)))}
                    className="sm:col-span-5 px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                  />
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={c.maxPoints}
                    onChange={(e) => setCriteria((prev) => prev.map((it, i) => (i === idx ? { ...it, maxPoints: Number(e.target.value) } : it)))}
                    className="sm:col-span-2 px-2 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setCriteria((prev) => prev.filter((_, i) => i !== idx))}
                    className="sm:col-span-1 text-xs text-[var(--fc-danger-ink)] cursor-pointer"
                  >
                    Del
                  </button>
                </div>
              ))}
            </div>
            <button type="submit" disabled={busy} className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer">
              Publish rubric
            </button>
          </form>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg divide-y divide-[var(--fc-border)]">
            {rubrics.length === 0 ? (
              <p className="p-8 text-sm text-[var(--fc-ink-muted)] text-center">No rubrics created yet.</p>
            ) : (
              rubrics.map((r) => (
                <div key={r.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-mono text-[var(--fc-ink-muted)]">
                      {r.competencyCode} · Pass {r.passScore}/{r.maxScore} pts
                    </p>
                    <p className="text-sm font-medium text-[var(--fc-ink)] mt-0.5">{r.title}</p>
                  </div>
                  <span className="text-xs text-[var(--fc-ink-muted)] tabular-nums">{r.criteria.length} criteria</span>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      {/* SUB-TAB 3: REVIEW QUEUE */}
      {subTab === 'review' ? (
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg divide-y divide-[var(--fc-border)]">
          {submissions.length === 0 ? (
            <p className="p-8 text-sm text-[var(--fc-ink-muted)] text-center">
              No student submissions in this cohort yet.
            </p>
          ) : (
            submissions.map((sub) => {
              const act = activities.find((a) => a.id === sub.activityId);
              return (
                <div key={sub.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-[var(--fc-ink-muted)]">
                      {act?.title ?? sub.activityId} · Attempt {sub.attemptNumber} · {SUBMISSION_STATUS_LABELS[sub.status]}
                    </p>
                    <p className="text-sm font-medium text-[var(--fc-ink)] mt-0.5">{sub.studentName}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenEvaluation(sub)}
                    className="px-4 py-1.5 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
                  >
                    Evaluate with rubric
                  </button>
                </div>
              );
            })
          )}
        </div>
      ) : null}

      {/* Rubric Evaluation Modal (AT-08, AT-09) */}
      {activeSub ? (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 flex items-center justify-center p-4">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-[var(--fc-border)] flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-[var(--fc-ink-muted)]">
                  Assessor rubric review · Attempt {activeSub.attemptNumber}
                </p>
                <h2 className="text-base font-semibold text-[var(--fc-ink)]">{activeSub.studentName}</h2>
              </div>
              <button type="button" onClick={() => setActiveSub(null)} className="text-[var(--fc-ink-secondary)] cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSubmitEvaluation(e)} className="p-6 overflow-y-auto space-y-5">
              <div className="p-4 border border-[var(--fc-border)] rounded-md bg-[var(--fc-canvas)] space-y-2">
                <p className="text-xs font-semibold text-[var(--fc-ink-secondary)]">Submitted evidence</p>
                <p className="text-sm text-[var(--fc-ink)] whitespace-pre-line">{activeSub.textResponse || '(No text response)'}</p>
                {activeSub.artifactUrl ? (
                  <a
                    href={activeSub.artifactUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block text-xs text-[var(--fc-accent-text)] underline"
                  >
                    {activeSub.artifactUrl}
                  </a>
                ) : null}
              </div>

              {subHistory.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--fc-ink-muted)]">
                    <History className="w-3.5 h-3.5" /> Submission history ({subHistory.length} snapshot{subHistory.length > 1 ? 's' : ''})
                  </p>
                  <div className="flex flex-wrap gap-3 text-xs text-[var(--fc-ink-muted)]">
                    {subHistory.map((h) => (
                      <span key={h.id} className="font-mono tabular-nums">
                        Attempt {h.attemptNumber} ({h.status}, v{h.contentVersion})
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              {!activeRubric ? (
                <p className="text-sm text-[var(--fc-danger-ink)]">Create and publish a rubric first before submitting an evaluation.</p>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs font-semibold text-[var(--fc-ink)]">
                    Rubric: {activeRubric.title} (pass {activeRubric.passScore}/{activeRubric.maxScore})
                  </p>
                  {activeRubric.criteria.map((c) => (
                    <div key={c.id} className="p-3 border border-[var(--fc-border)] rounded-md grid sm:grid-cols-12 gap-3 items-center">
                      <div className="sm:col-span-6">
                        <p className="text-sm font-medium text-[var(--fc-ink)]">{c.title}</p>
                        <p className="text-xs text-[var(--fc-ink-muted)]">{c.description}</p>
                      </div>
                      <div className="sm:col-span-2">
                        <input
                          type="number"
                          min={0}
                          max={c.maxPoints}
                          value={evalScores[c.id]?.score ?? 0}
                          onChange={(e) =>
                            setEvalScores((prev) => ({
                              ...prev,
                              [c.id]: { score: Number(e.target.value), note: prev[c.id]?.note ?? '' },
                            }))
                          }
                          className="w-full px-2 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md tabular-nums"
                        />
                        <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5">/ {c.maxPoints} pts</p>
                      </div>
                      <input
                        placeholder="Assessor note"
                        value={evalScores[c.id]?.note ?? ''}
                        onChange={(e) =>
                          setEvalScores((prev) => ({
                            ...prev,
                            [c.id]: { score: prev[c.id]?.score ?? 0, note: e.target.value },
                          }))
                        }
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md"
                      />
                    </div>
                  ))}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Submission outcome</label>
                  <select
                    value={evalOutcome}
                    onChange={(e) => setEvalOutcome(e.target.value as EvaluationOutcome)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value={SubmissionStatus.FEEDBACK_AVAILABLE}>Feedback available</option>
                    <option value={SubmissionStatus.REVISION_REQUESTED}>Revision requested</option>
                    <option value={SubmissionStatus.ACCEPTED}>Accepted</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                    Explicit competency mastery decision
                  </label>
                  <select
                    value={evalMastery}
                    onChange={(e) => setEvalMastery(e.target.value as MasteryStatus)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    {Object.entries(MASTERY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Feedback to student</label>
                <textarea
                  required
                  rows={3}
                  value={evalFeedback}
                  onChange={(e) => setEvalFeedback(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md"
                />
              </div>

              <div className="flex items-center justify-end gap-3">
                <button type="button" onClick={() => setActiveSub(null)} className="px-4 py-2 text-xs text-[var(--fc-ink-secondary)] cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !activeRubric}
                  className="px-5 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md disabled:opacity-50 cursor-pointer"
                >
                  Save evaluation & mastery
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
