import { useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Brain,
  ChevronDown,
  Compass,
  GraduationCap,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { ThemeSwitcherBar } from './common/AppearanceMenu.tsx';
import heroCampusImg from '../assets/images/first_class_hero_campus_1797768664040.jpg';

interface LandingAuthProps {
  onSignIn: () => Promise<void>;
  onEmailSignIn: (email: string, password: string) => Promise<void>;
  onEmailSignUp: (displayName: string, email: string, password: string) => Promise<void>;
  onPasswordReset: (email: string) => Promise<void>;
  signingIn: boolean;
  errorMessage: string | null;
  statusMessage?: string | null;
}

const CORE_LOOP = [
  'Understand',
  'Diagnose',
  'Prioritise',
  'Act',
  'Measure',
  'Support',
  'Improve',
  'Adapt',
];

const FIVE_SYSTEMS = [
  {
    number: '01',
    title: 'Academic Intelligence System',
    detail:
      'Maps your starting point, courses, assessments, and study consistency into one honest Academic State — surfacing risks, priorities, and clear next steps grounded in real evidence rather than guesswork.',
  },
  {
    number: '02',
    title: 'Programme Delivery System',
    detail:
      'Organises published weekly learning paths with sequential unlocking, video resume, and structured practice. Every week clearly shows what is complete, what is open, and what is required to progress.',
  },
  {
    number: '03',
    title: 'Academic Community & Support',
    detail:
      'Brings together human Academic Coaching, live sessions, Cohort Accountability Pods, and cross-cohort Academic Peer Pods — fostering steady encouragement while keeping confidential grades private.',
  },
  {
    number: '04',
    title: 'Student Transformation System',
    detail:
      'Turns ambition into daily execution with one-time onboarding, baseline-aware goals with history, timed study sessions, missions, curated opportunities, graduation review, and verifiable PDF certificates.',
  },
  {
    number: '05',
    title: 'Trust & Governance System',
    detail:
      'Protects academic integrity with role-scoped access, verified sign-in, immutable record histories, and transparent standards that keep every progress claim earned and auditable.',
  },
];

const WORKSPACE_SHOWCASES = [
  {
    icon: Brain,
    title: 'Academic Command Centre',
    detail:
      'Track your semesters, courses, assessments, study consistency, risk signals, priorities, and daily focus in one place. When information has not been recorded yet, FIRST CLASS states that honestly instead of filling in zeros.',
  },
  {
    icon: Sparkles,
    title: 'Complementary AI & Human Coaching',
    detail:
      'The AI Academic Coach translates your real academic record into structured guidance and study briefs, while human Academic Coaches (uniting Coach and Mentor in one role) review progress, guide interventions, and offer personal support.',
  },
  {
    icon: PlayCircle,
    title: 'Structured Learning & Video Resume',
    detail:
      'Follow published programme weeks sequentially with clear progression requirements. Lesson videos resume where you left off — keeping viewing progress strictly separate from verified competency mastery.',
  },
  {
    icon: BookOpen,
    title: 'Practice & Rubric-Verified Mastery',
    detail:
      'Complete worksheets, quizzes, and assignments supported by submission histories and rubric evaluations. Watching videos, attending sessions, or logging study time never substitutes for demonstrated competency.',
  },
  {
    icon: Users,
    title: 'FIRST CLASS LIVE & Peer Pods',
    detail:
      'Join live sessions with attendance records and follow-up notes. Collaborate inside Cohort Accountability Pods or cross-cohort Academic Peer Pods without exposing confidential grades to peers.',
  },
  {
    icon: Award,
    title: 'Verified Certificates & Credentials',
    detail:
      'Earn immutable PDF certificates only after active graduation criteria are met and reviewed by an administrator. Each credential can be verified by its exact Certificate ID.',
  },
];

const QUESTIONS = [
  'Where do I genuinely stand academically right now?',
  'Where am I heading if my current pattern continues?',
  'Which gaps, habits, or bottlenecks are holding me back?',
  'What guidance or human support will help most right now?',
  'What is the most purposeful action I should take next?',
  'What measurable improvement have I earned over time?',
  'Which opportunities fit my readiness and direction?',
];

const FAQS = [
  {
    q: 'Is FIRST CLASS just an online course platform or an AI chatbot?',
    a: 'No. FIRST CLASS is an Academic Intelligence System that connects your academic starting point, courses, study habits, assessments, coaching, and measurable progress inside one structured workspace. It helps you understand what needs attention and act deliberately over time.',
  },
  {
    q: 'How do the AI Academic Coach and human Academic Coach work together?',
    a: 'They are designed to complement each other. The AI Academic Coach produces structured briefings grounded in your recorded academic state, while the human Academic Coach (uniting Coach and Mentor in one role) provides personal review, intervention follow-up, and accountability.',
  },
  {
    q: 'Does watching a video or completing a study session count as mastery?',
    a: 'No. FIRST CLASS strictly separates video playback, reflections, attendance, study sessions, and missions from competency mastery. Mastery is established only through approved assessments and rubric-based evaluations.',
  },
  {
    q: 'Can I start using FIRST CLASS before joining a programme cohort?',
    a: 'Yes. You can complete your academic profile, set a baseline-aware goal, record semesters, courses, assessments, and study sessions, track missions, and join Academic Peer Pods inside the workspace before cohort enrolment.',
  },
  {
    q: 'How are certificates issued, and are payments active today?',
    a: 'Certificates are issued only by authorised administrators after active graduation criteria are satisfied and reviewed by a person. Pricing, paid checkout, external storage migrations, SMS, and WhatsApp channels remain intentionally deferred until approved.',
  },
];

export function LandingAuth({
  onSignIn,
  onEmailSignIn,
  onEmailSignUp,
  onPasswordReset,
  signingIn,
  errorMessage,
  statusMessage,
}: LandingAuthProps) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const handleEmailSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (authMode === 'reset') {
      await onPasswordReset(email);
      return;
    }
    if (authMode === 'signup') {
      await onEmailSignUp(displayName, email, password);
      return;
    }
    await onEmailSignIn(email, password);
  };

  return (
    <div className="min-h-screen bg-[var(--fc-canvas)] text-[var(--fc-ink)] flex flex-col">
      {/* 3-zone Top Bar Contract — adapts across Signature, Light, and Dark */}
      <header
        className="border-b sticky top-0 z-30"
        style={{
          backgroundColor: 'var(--fc-header-bg)',
          borderColor: 'var(--fc-header-border)',
          color: 'var(--fc-header-ink)',
        }}
      >
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#top"
            className="font-display text-lg font-semibold tracking-tight whitespace-nowrap shrink-0 inline-flex items-center gap-2"
            style={{ color: 'var(--fc-header-ink)' }}
          >
            <GraduationCap className="w-5 h-5 shrink-0" style={{ color: 'var(--fc-gold)' }} aria-hidden="true" />
            FIRST CLASS
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium" style={{ color: 'var(--fc-header-muted)' }}>
            <a href="#systems" className="hover:opacity-100 opacity-85 transition-opacity whitespace-nowrap shrink-0">
              Systems
            </a>
            <a href="#journey" className="hover:opacity-100 opacity-85 transition-opacity whitespace-nowrap shrink-0">
              Journey
            </a>
            <a href="#ecosystem" className="hover:opacity-100 opacity-85 transition-opacity whitespace-nowrap shrink-0">
              Ecosystem
            </a>
            <a href="#faq" className="hover:opacity-100 opacity-85 transition-opacity whitespace-nowrap shrink-0">
              FAQ
            </a>
          </nav>

          <button
            type="button"
            onClick={() => void onSignIn()}
            disabled={signingIn}
            className="px-4 py-2 text-xs font-semibold rounded-md disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            style={{
              backgroundColor: 'var(--fc-gold)',
              color: '#14243B',
            }}
          >
            {signingIn ? 'Signing in...' : 'Sign in'}
          </button>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Split */}
        <section
          className="border-b border-[var(--fc-border)]"
          style={{ background: 'var(--fc-hero-backdrop)' }}
        >
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-12 md:py-16 grid lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-[var(--fc-ink-muted)] mb-4">
              Academic Intelligence System
            </p>
            <h1 className="font-display text-[clamp(2.25rem,4vw,3.4rem)] leading-[1.08] font-semibold text-[var(--fc-ink)] max-w-xl">
              First class isn’t a result you hope for. It’s a level you train for.
            </h1>
            <p className="mt-5 text-[15px] leading-relaxed text-[var(--fc-ink-secondary)] max-w-[54ch]">
              FIRST CLASS helps you understand your academic starting point, pinpoint the gaps holding you back, build consistent study discipline, and develop verified mastery — uniting evidence-based intelligence with complementary AI and human coaching.
            </p>

            {errorMessage ? (
              <div className="mt-5 p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-sm text-[var(--fc-danger-ink)]" role="alert">
                {errorMessage}
              </div>
            ) : null}

            {statusMessage ? (
              <div className="mt-5 p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-sm text-[var(--fc-forest-ink)]" role="status">
                {statusMessage}
              </div>
            ) : null}

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void onSignIn()}
                disabled={signingIn}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {signingIn ? 'Signing in...' : 'Continue with Google'}
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setShowEmailForm((prev) => !prev)}
                className="px-4 py-2.5 text-sm font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {showEmailForm ? 'Hide email sign-in' : 'Use email & password'}
              </button>
              <a
                href="#ecosystem"
                className="px-2 py-2.5 text-sm font-medium text-[var(--fc-accent-text)] hover:underline whitespace-nowrap shrink-0"
              >
                Explore FIRST CLASS
              </a>
            </div>
            <div className="mt-6 flex items-center gap-3 flex-wrap">
              <span className="text-xs font-medium text-[var(--fc-ink-muted)]">Preview theme</span>
              <ThemeSwitcherBar />
            </div>

            {showEmailForm ? (
              <form
                onSubmit={(e) => void handleEmailSubmit(e)}
                className="mt-5 p-5 bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg space-y-3.5 max-w-md"
              >
                <div className="flex items-center gap-4 border-b border-[var(--fc-border)] pb-2 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setAuthMode('signin')}
                    className={`cursor-pointer ${authMode === 'signin' ? 'text-[var(--fc-accent-text)] font-semibold' : 'text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)]'}`}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMode('signup')}
                    className={`cursor-pointer ${authMode === 'signup' ? 'text-[var(--fc-accent-text)] font-semibold' : 'text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)]'}`}
                  >
                    Create account
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMode('reset')}
                    className={`cursor-pointer ${authMode === 'reset' ? 'text-[var(--fc-accent-text)] font-semibold' : 'text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)]'}`}
                  >
                    Reset password
                  </button>
                </div>

                {authMode === 'signup' ? (
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                      Full name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md focus:outline-none focus:border-[var(--fc-accent)]"
                      placeholder="Adaeze Okafor"
                    />
                  </div>
                ) : null}

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md focus:outline-none focus:border-[var(--fc-accent)]"
                    placeholder="you@university.edu"
                  />
                </div>

                {authMode !== 'reset' ? (
                  <div>
                    <label htmlFor="auth-password" className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">
                      Password
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-[var(--fc-border-strong)] rounded-md focus:outline-none focus:border-[var(--fc-accent)]"
                      placeholder="At least 8 characters"
                    />
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={signingIn}
                  className="w-full px-4 py-2 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {signingIn
                    ? 'Processing...'
                    : authMode === 'signup'
                      ? 'Create account & send verification email'
                      : authMode === 'reset'
                        ? 'Send password reset email'
                        : 'Sign in with email'}
                </button>
                <p className="text-[11px] text-[var(--fc-ink-muted)] leading-relaxed">
                  Email/password accounts require email verification before workspace access. Custom SMS/email OTP codes remain deferred.
                </p>
              </form>
            ) : null}
          </div>

          <div
            className="lg:col-span-6 relative min-h-[300px] lg:min-h-[420px] rounded-xl overflow-hidden border bg-[var(--fc-surface-tint)]"
            style={{ borderColor: 'var(--fc-banner-border)', boxShadow: 'var(--fc-shadow-card)' }}
          >
            <img
              src={heroCampusImg}
              alt="Sunlit university library atrium symbolising calm, disciplined academic focus"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
        </section>

        {/* Core Operating Loop / Transformation Journey */}
        <section id="journey" className="border-t border-[var(--fc-border)] bg-[var(--fc-surface)]">
          <div className="max-w-[1200px] mx-auto px-6 py-12">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
              <div>
                <p className="text-xs font-medium text-[var(--fc-ink-muted)]">How FIRST CLASS works</p>
                <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-1">
                  From clarity to measurable mastery
                </h2>
              </div>
              <p className="text-sm text-[var(--fc-ink-secondary)] max-w-[46ch]">
                Every module connects to one evolving academic record — turning insight into purposeful action, honest measurement, and continuous adaptation.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
              {CORE_LOOP.map((step, idx) => (
                <div
                  key={step}
                  className="border border-[var(--fc-border)] rounded-md px-3 py-3 bg-[var(--fc-surface-muted)]"
                >
                  <span className="font-mono text-[11px] text-[var(--fc-ink-muted)] tabular-nums">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <p className="text-sm font-semibold text-[var(--fc-ink)] mt-1">{step}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Five Interconnected Systems */}
        <section id="systems" className="border-t border-[var(--fc-border)] bg-[var(--fc-canvas)]">
          <div className="max-w-[1200px] mx-auto px-6 py-14">
            <div className="max-w-2xl mb-10">
              <p className="text-xs font-medium text-[var(--fc-ink-muted)]">System architecture</p>
              <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-1">
                Five connected pillars of academic growth
              </h2>
              <p className="text-sm text-[var(--fc-ink-secondary)] mt-2 leading-relaxed">
                Built as an integrated Academic Intelligence System — not another video library or standalone AI chatbot.
              </p>
            </div>
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {FIVE_SYSTEMS.map((item) => (
                <div
                  key={item.number}
                  className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-6"
                >
                  <span className="font-mono text-xs text-[var(--fc-ink-muted)] tabular-nums">{item.number}.</span>
                  <h3 className="text-base font-semibold text-[var(--fc-ink)] mt-2">{item.title}</h3>
                  <p className="text-sm text-[var(--fc-ink-secondary)] mt-2 leading-relaxed">{item.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Workspace Ecosystem Showcases */}
        <section id="ecosystem" className="border-t border-[var(--fc-border)] bg-[var(--fc-surface)]">
          <div className="max-w-[1200px] mx-auto px-6 py-14">
            <div className="max-w-2xl mb-10">
              <p className="text-xs font-medium text-[var(--fc-ink-muted)]">Inside the workspace</p>
              <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-1">
                Designed for students, Academic Coaches, and programme teams
              </h2>
            </div>
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {WORKSPACE_SHOWCASES.map((item) => {
                const Icon = item.icon;
                return (
                  <article key={item.title} className="pt-5 border-t border-[var(--fc-border)] space-y-2.5">
                    <div className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-[var(--fc-surface-tint)] text-[var(--fc-accent-text)]">
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <h3 className="text-base font-semibold text-[var(--fc-ink)]">{item.title}</h3>
                    <p className="text-sm text-[var(--fc-ink-secondary)] leading-relaxed">{item.detail}</p>
                  </article>
                );
              })}
            </div>

            <div className="mt-10 grid md:grid-cols-2 gap-6">
              <div className="border border-[var(--fc-border)] rounded-lg p-5 bg-[var(--fc-surface-muted)] flex items-start gap-3">
                <Compass className="w-5 h-5 text-[var(--fc-accent-text)] shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Opportunity Hub &amp; Alumni</h3>
                  <p className="text-xs text-[var(--fc-ink-secondary)] mt-1 leading-relaxed">
                    Discover curated scholarships, internships, research, and fellowships with clear eligibility summaries, sources, and verification dates. Graduates transition into alumni status following human review.
                  </p>
                </div>
              </div>
              <div className="border border-[var(--fc-border)] rounded-lg p-5 bg-[var(--fc-surface-muted)] flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-[var(--fc-accent-text)] shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Honest Standards &amp; Availability</h3>
                  <p className="text-xs text-[var(--fc-ink-secondary)] mt-1 leading-relaxed">
                    FIRST CLASS makes no promise of guaranteed grades or automatic outcomes — real progress comes from consistent effort and measured feedback. Paid checkout, external storage migrations, SMS, and WhatsApp channels remain intentionally deferred until approved.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Guiding questions */}
        <section id="principles" className="border-t border-[var(--fc-border)] bg-[var(--fc-canvas)]">
          <div className="max-w-[1200px] mx-auto px-6 py-14 grid md:grid-cols-12 gap-8">
            <div className="md:col-span-4">
              <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)]">
                Seven questions that guide every decision
              </h2>
              <p className="text-sm text-[var(--fc-ink-secondary)] mt-3 leading-relaxed">
                Every workflow, measurement, and coaching conversation in FIRST CLASS exists to answer real questions about your academic journey.
              </p>
            </div>
            <div className="md:col-span-8 divide-y divide-[var(--fc-border)] border-t border-b border-[var(--fc-border)]">
              {QUESTIONS.map((q, idx) => (
                <div key={q} className="py-3.5 flex items-baseline gap-4 text-sm">
                  <span className="font-mono text-xs text-[var(--fc-ink-muted)] tabular-nums shrink-0">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span className="text-[var(--fc-ink)]">{q}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="border-t border-[var(--fc-border)] bg-[var(--fc-surface)]">
          <div className="max-w-[900px] mx-auto px-6 py-14">
            <h2 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mb-6">
              Frequently asked questions
            </h2>
            <div className="divide-y divide-[var(--fc-border)] border-t border-b border-[var(--fc-border)]">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full py-4 flex items-center justify-between gap-4 text-left text-sm font-semibold text-[var(--fc-ink)] cursor-pointer"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 text-[var(--fc-ink-muted)] shrink-0 transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {isOpen ? (
                      <p className="pb-4 text-sm text-[var(--fc-ink-secondary)] leading-relaxed max-w-[70ch]">
                        {item.a}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Final Workspace CTA */}
        <section className="border-t border-[var(--fc-border)] bg-[var(--fc-canvas)]">
          <div className="max-w-[1200px] mx-auto px-6 py-12 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--fc-ink)]">
                Ready to train at a higher academic standard?
              </h2>
              <p className="text-sm text-[var(--fc-ink-secondary)] mt-1">
                Sign in to build your academic profile, understand your starting point, and move forward with structured focus, honest measurement, and guided support.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onSignIn()}
              disabled={signingIn}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {signingIn ? 'Signing in...' : 'Enter FIRST CLASS'}
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--fc-border)] bg-[var(--fc-surface)]">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-6 flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--fc-ink-muted)]">
          <span>FIRST CLASS — Academic Intelligence System</span>
          <span>First class isn’t a result you hope for. It’s a level you train for.</span>
        </div>
      </footer>
    </div>
  );
}
