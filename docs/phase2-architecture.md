# FIRST CLASS — Phase 2 Architecture Notes

## Scope Implemented
Phase 2 implements **Activities, Interactive Worksheets, Assignments, Quizzes, Reusable Rubrics & Competency Mastery Evaluation** (`AT-07`, `AT-08`, `AT-09`, `AT-15`):

- **Reusable Rubrics (`/rubrics/{rubricId}`):** Criteria, descriptions, performance levels, max points, pass score, and competency mapping. Published rubrics are transparent to students; writes are restricted to administrators/assessors.
- **Cohort Learning Activities (`/cohorts/{cohortId}/activities/{activityId}`):** Cohort-isolated `assignment`, `interactive_worksheet`, and `quiz` records linked to a week and competency.
- **Assignment Submissions (`/submissions/{submissionId}`) & Immutable History (`.../history/{historyId}`):** Enforces the lifecycle (`draft -> submitted -> under_review -> feedback_available / revision_requested -> resubmitted -> accepted`). Students cannot alter `assessorId`, `feedbackSummary`, or accept their own work.
- **Interactive Worksheets (`/worksheetResponses/{responseId}`):** Structured `short_text`, `long_text`, `rating`, and `checkbox` inputs with draft save and required-field validation.
- **Quizzes (`/quizAttempts/{attemptId}`):** Immutable attempt records with objective scoring for `single_choice`/`true_false` questions and `requiresManualReview: true` for `short_answer` items.
- **Rubric Evaluations (`/rubricEvaluations/{evaluationId}`) & Mastery Records (`/masteryRecords/{recordId}`):** Assessor evaluations atomically record criterion scores, feedback, submission outcome, and explicit competency mastery state (`not_assessed`, `not_yet_demonstrated`, `developing`, `demonstrated`, `retained`, `transferred`).

## Known Limitation
- Objective quiz grading currently runs through the shared pure scorer (`src/domain/assessmentEngine.ts`) in the client SDK. Moving answer-key storage and grading into a server-side endpoint is recommended once privileged backend runtime IAM is enabled.
