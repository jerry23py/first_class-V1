export type TourRoleId = 'student' | 'academic_coach' | 'admin' | 'super_admin';

export interface TourStep {
  id: string;
  target?: string;
  title: string;
  body: string;
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'center';
}

export const ROLE_TOURS: Record<TourRoleId, { label: string; steps: TourStep[] }> = {
  student: {
    label: 'Student Walkthrough',
    steps: [
      {
        id: 'student_welcome',
        target: 'student-welcome-banner',
        title: 'Welcome to FIRST CLASS',
        body: 'Your Academic Intelligence Operating System connects your courses, programme learning, assessments, study habits, and support in one calm workspace.',
        placement: 'bottom',
      },
      {
        id: 'student_command',
        target: 'student-five-questions',
        title: 'Academic Command Centre',
        body: 'Start here to see five clear answers immediately: your current academic position, what to do today, what needs attention, your progress, and where to get help.',
        placement: 'bottom',
      },
      {
        id: 'student_cohort',
        target: 'student-nav-cohort',
        title: 'My Cohort',
        body: 'Review your active cohort schedule, assigned Academic Coach, cohort roster context, and upcoming programme milestones.',
        placement: 'right',
      },
      {
        id: 'student_curriculum',
        target: 'student-nav-learning',
        title: 'Curriculum & Mastery',
        body: 'View every published week in your programme. Complete each week’s requirements to unlock the next one sequentially. Watching videos records engagement, never automatic mastery.',
        placement: 'right',
      },
      {
        id: 'student_study',
        target: 'student-nav-study',
        title: 'Study Timer & Missions',
        body: 'Run focused timed study sessions, log academic check-ins, and track missions and goals that build measurable consistency.',
        placement: 'right',
      },
      {
        id: 'student_weekly_reports',
        target: 'student-nav-weekly-reports',
        title: 'Weekly Reports',
        body: 'Complete your weekly baseline check-in via the Tally or Google Form link shared to your WhatsApp or email, and review past submitted snapshots here.',
        placement: 'right',
      },
      {
        id: 'student_assessments',
        target: 'student-nav-assessments',
        title: 'Courses & Assessments',
        body: 'Log tests, exams, and assignments, review rubric feedback, and follow your verified mastery records over time.',
        placement: 'right',
      },
      {
        id: 'student_community',
        target: 'student-nav-community',
        title: 'Study Pod (Peer)',
        body: 'Collaborate with peers in Study Pods for shared accountability, peer discussions, and structured study momentum.',
        placement: 'right',
      },
      {
        id: 'student_live',
        target: 'student-nav-live',
        title: 'LIVE & Cohort Pods',
        body: 'Join native FIRST CLASS LIVE classrooms right inside the app, view scheduled cohort sessions, and track your live attendance.',
        placement: 'right',
      },
      {
        id: 'student_support',
        target: 'student-nav-coach',
        title: 'Academic Coach & Interventions',
        body: 'Open your Academic Coach workspace for grounded briefings, personalised recommendations, and active intervention guidance whenever you need support.',
        placement: 'right',
      },
      {
        id: 'student_ecosystem',
        target: 'student-nav-ecosystem',
        title: 'Notifications, Opportunities & Certificates',
        body: 'Check your in-app notifications, explore matched scholarships and internships, monitor graduation readiness, and verify official certificates.',
        placement: 'right',
      },
      {
        id: 'student_profile',
        target: 'student-nav-profile',
        title: 'Profile & Settings',
        body: 'Manage your notification preferences, appearance themes, and Account & Security — including setting up a password if you signed in with Google.',
        placement: 'right',
      },
    ],
  },
  academic_coach: {
    label: 'Academic Coach Walkthrough',
    steps: [
      {
        id: 'coach_dashboard',
        target: 'staff-banner',
        title: 'Coach Dashboard',
        body: 'Welcome to the unified Academic Coach workspace. All assigned cohorts, student evidence, coaching sessions, communications, and reports live here under strict cohort privacy.',
        placement: 'bottom',
      },
      {
        id: 'coach_students',
        target: 'staff-tab-overview',
        title: 'Assigned Students',
        body: 'Review the active roster for your assigned cohort and see which students need attention first.',
        placement: 'bottom',
      },
      {
        id: 'coach_evidence',
        target: 'staff-cohort-selector',
        title: 'Academic State & Student Evidence',
        body: 'Switch between assigned cohorts to inspect student progress, evidence coverage, and submission context without cross-cohort exposure.',
        placement: 'bottom',
      },
      {
        id: 'coach_interventions',
        target: 'staff-tab-interventions',
        title: 'Interventions',
        body: 'Triage flagged interventions, record your coaching notes, set recommended actions, and keep every decision attributed to your account.',
        placement: 'bottom',
      },
      {
        id: 'coach_reports',
        target: 'staff-tab-reports',
        title: 'Weekly Reports',
        body: 'Review read-only weekly baseline snapshots submitted by students via Tally or Google Form to see stress, attendance, and curriculum progress over time.',
        placement: 'bottom',
      },
      {
        id: 'coach_comms',
        target: 'staff-tab-comms',
        title: 'Check-Ins & Comms',
        body: 'Send personalised weekly Tally check-in links to assigned students via WhatsApp, track delivery outcomes, review submissions, and acknowledge privacy-safe coach alerts.',
        placement: 'bottom',
      },
      {
        id: 'coach_sessions',
        target: 'staff-tab-sessions',
        title: 'Live Sessions & Follow-Ups',
        body: 'Schedule and host native FIRST CLASS LIVE classrooms inside the app, record attendance, and save immutable session follow-ups.',
        placement: 'bottom',
      },
    ],
  },
  admin: {
    label: 'Administrator Walkthrough',
    steps: [
      {
        id: 'admin_programmes',
        target: 'admin-tab-programmes',
        title: 'Programme Management',
        body: 'Create and manage academic programmes, draft new versions, and control published curriculum baselines.',
        placement: 'bottom',
      },
      {
        id: 'admin_curriculum',
        target: 'admin-banner',
        title: 'Curriculum Authoring',
        body: 'Build weekly learning journeys with videos, reading lessons, worksheets, and configurable progression rules before releasing them to cohorts.',
        placement: 'bottom',
      },
      {
        id: 'admin_cohorts',
        target: 'admin-tab-cohorts',
        title: 'Cohorts & Access',
        body: 'Create cohorts pinned to published programme versions, enrol students, assign Academic Coaches, and configure weekly release schedules.',
        placement: 'bottom',
      },
      {
        id: 'admin_assessments',
        target: 'admin-tab-assessments',
        title: 'Activities & Assessment',
        body: 'Configure objective quizzes, accepted short answers, assignment prompts, and rubrics that evaluate real demonstrated mastery.',
        placement: 'bottom',
      },
      {
        id: 'admin_live_pods',
        target: 'admin-tab-live_pods',
        title: 'Live & Cohort Pods',
        body: 'Oversee scheduled FIRST CLASS LIVE sessions, cohort pod organisation, and collaborative delivery settings.',
        placement: 'bottom',
      },
      {
        id: 'admin_intelligence',
        target: 'admin-tab-intelligence',
        title: 'Academic Intelligence',
        body: 'Monitor academic state signals, risk indicators, recommendations, and intervention workflows across cohorts.',
        placement: 'bottom',
      },
      {
        id: 'admin_ecosystem',
        target: 'admin-tab-ecosystem',
        title: 'Ecosystem, Notifications & Graduation',
        body: 'Publish opportunities, deliver in-app notifications, manage graduation criteria, and issue verified certificates.',
        placement: 'bottom',
      },
      {
        id: 'admin_metrics',
        target: 'admin-tab-metrics',
        title: 'Metric Registry',
        body: 'Review institutional metric definitions, baselines, and evidence standards governing academic analytics.',
        placement: 'bottom',
      },
      {
        id: 'admin_reporting',
        target: 'admin-tab-audit',
        title: 'Audit Trail',
        body: 'Inspect immutable intervention, notification, and administrative audit logs to verify governance and integrity.',
        placement: 'bottom',
      },
    ],
  },
  super_admin: {
    label: 'Super Admin Walkthrough',
    steps: [
      {
        id: 'sa_overview',
        target: 'sa-nav-overview',
        title: 'Platform Overview',
        body: 'Review top-level governance metrics, platform status, and quick jumps across every administrative surface.',
        placement: 'right',
      },
      {
        id: 'sa_users',
        target: 'sa-nav-users',
        title: 'User & Administrator Management',
        body: 'Manage student, staff, and administrator accounts cleanly with auditable status changes and re-authenticated sensitive actions.',
        placement: 'right',
      },
      {
        id: 'sa_roles',
        target: 'sa-nav-permissions',
        title: 'Roles & Permissions',
        body: 'Assign least-privilege permission groups so ordinary administrators only see and operate the modules required for their role.',
        placement: 'right',
      },
      {
        id: 'sa_config',
        target: 'sa-nav-config',
        title: 'Platform Configuration',
        body: 'Adjust global platform settings, maintenance banners, and system policies from guided controls instead of raw technical files.',
        placement: 'right',
      },
      {
        id: 'sa_audit',
        target: 'sa-nav-audit',
        title: 'Security & Audit',
        body: 'Inspect immutable security and governance audit logs across every role, programme, and sensitive operation.',
        placement: 'right',
      },
      {
        id: 'sa_health',
        target: 'sa-nav-maintenance',
        title: 'System Health',
        body: 'Check platform maintenance controls, integration readiness, and operational safeguards.',
        placement: 'right',
      },
    ],
  },
};
