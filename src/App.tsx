import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { GraduationCap } from 'lucide-react';
import { AdminStudio } from './components/admin/AdminStudio.tsx';
import { AppearanceMenu } from './components/common/AppearanceMenu.tsx';
import { ErrorBoundary } from './components/common/ErrorBoundary.tsx';
import { GuidedTour } from './components/common/GuidedTour.tsx';
import { LandingAuth } from './components/LandingAuth.tsx';
import { StaffWorkspace } from './components/staff/StaffWorkspace.tsx';
import { StudentWorkspace } from './components/student/StudentWorkspace.tsx';
import { SuperAdminConsole } from './components/superadmin/SuperAdminConsole.tsx';
import { useTheme, type AppTheme } from './context/ThemeContext.tsx';
import { isStaffRole } from './domain/ecosystemEngine.ts';
import type { TourRoleId } from './domain/tourDefinitions.ts';
import {
  auth,
  logOut,
  resetPasswordEmail,
  sendVerificationEmail,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
} from './lib/firebase.ts';
import {
  ensureUserProfile,
  markUserTourCompleted,
  saveUserThemePreference,
} from './services/firestoreService.ts';
import { getGlobalSystemConfig } from './services/superAdminService.ts';
import { ROLE_LABELS, type AdminPermission, type UserProfile } from './types/domain.ts';

type WorkspaceMode = 'super_admin' | 'admin' | 'staff' | 'student';

function mapAuthError(err: unknown): string {
  const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Console. Enable it under Authentication → Sign-in method, or use Google Sign-In.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please try again or reset your password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in or resetting your password.';
    case 'auth/weak-password':
      return 'Choose a stronger password (at least 8 characters recommended).';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    default:
      return 'Authentication could not be completed. Please verify your details and try again.';
  }
}

function resolveTourRole(
  mode: WorkspaceMode,
  isSuperAdmin: boolean,
  isAdmin: boolean,
): TourRoleId {
  if (mode === 'super_admin' && isSuperAdmin) return 'super_admin';
  if (mode === 'admin' && isAdmin) return 'admin';
  if (mode === 'staff') return 'academic_coach';
  return 'student';
}

function AppShell() {
  const { hydrateAccountTheme, registerPersistHandler } = useTheme();
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [isSuspended, setIsSuspended] = useState(false);
  const [adminPermissions, setAdminPermissions] = useState<AdminPermission[]>([]);
  const [maintenanceNotice, setMaintenanceNotice] = useState<{ active: boolean; message: string } | null>(null);
  const [mode, setMode] = useState<WorkspaceMode>('student');
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [completedTours, setCompletedTours] = useState<string[]>([]);
  const [studentOnboardingDone, setStudentOnboardingDone] = useState(false);
  const [activeTourRole, setActiveTourRole] = useState<TourRoleId | null>(null);
  const [tourAutoChecked, setTourAutoChecked] = useState<Record<string, boolean>>({});
  const [profileOpenSignal, setProfileOpenSignal] = useState(0);

  // Register account persistence handler for theme changes
  useEffect(() => {
    if (!profile?.uid) {
      registerPersistHandler(null);
      return;
    }
    const uid = profile.uid;
    registerPersistHandler(async (nextTheme: AppTheme) => {
      await saveUserThemePreference(uid, nextTheme);
    });
    return () => registerPersistHandler(null);
  }, [profile?.uid, registerPersistHandler]);

  const loadMaintenanceNotice = async () => {
    try {
      const cfg = await getGlobalSystemConfig();
      if (cfg.maintenanceMode) {
        setMaintenanceNotice({
          active: true,
          message:
            cfg.maintenanceMessage?.trim() ||
            'Scheduled platform maintenance is currently active. Some operational changes may be temporarily paused.',
        });
      } else {
        setMaintenanceNotice(null);
      }
    } catch {
      setMaintenanceNotice(null);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setProfile(null);
        setIsAdmin(false);
        setIsSuperAdmin(false);
        setIsSuspended(false);
        setAdminPermissions([]);
        setMaintenanceNotice(null);
        setUnverifiedEmail(null);
        setCompletedTours([]);
        setStudentOnboardingDone(false);
        setActiveTourRole(null);
        setTourAutoChecked({});
        setMode('student');
        setAuthReady(true);
        return;
      }

      if (!firebaseUser.emailVerified) {
        setProfile(null);
        setIsAdmin(false);
        setIsSuperAdmin(false);
        setIsSuspended(false);
        setAdminPermissions([]);
        setMaintenanceNotice(null);
        setUnverifiedEmail(firebaseUser.email || 'your email address');
        setAuthReady(true);
        return;
      }

      setUnverifiedEmail(null);
      try {
        const tokenResult = await firebaseUser
          .getIdTokenResult(true)
          .catch(() => firebaseUser.getIdTokenResult());
        if (tokenResult.claims.email_verified !== true) {
          setProfile(null);
          setIsAdmin(false);
          setIsSuperAdmin(false);
          setIsSuspended(false);
          setAdminPermissions([]);
          setMaintenanceNotice(null);
          setUnverifiedEmail(firebaseUser.email || 'your email address');
          setAuthReady(true);
          return;
        }
        const res = await ensureUserProfile({
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          displayName: firebaseUser.displayName,
          emailVerified: true,
        });
        setProfile(res.profile);
        setIsAdmin(res.isAdmin);
        setIsSuperAdmin(res.isSuperAdmin);
        setIsSuspended(res.isSuspended);
        setAdminPermissions(res.permissions);
        setCompletedTours(Array.isArray(res.profile.completedTours) ? res.profile.completedTours : []);
        if (res.profile.themePreference) {
          hydrateAccountTheme(res.profile.themePreference);
        }
        setMode(
          res.isSuperAdmin
            ? 'super_admin'
            : res.isAdmin
              ? 'admin'
              : isStaffRole(res.profile.primaryRole)
                ? 'staff'
                : 'student',
        );
        setAuthError(null);
        if (!res.isSuspended) {
          void loadMaintenanceNotice();
        }
      } catch (err) {
        console.error('Failed to sync user profile:', err);
        setAuthError('Unable to load your profile. Verify your account email is verified and try again.');
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, [hydrateAccountTheme]);

  // First-time guided walkthrough trigger (only once per role, and for students strictly after onboarding)
  useEffect(() => {
    if (!profile || isSuspended) return;
    const roleTourId = resolveTourRole(mode, isSuperAdmin, isAdmin);
    if (roleTourId === 'student' && !studentOnboardingDone) return;
    if (tourAutoChecked[roleTourId]) return;
    if (completedTours.includes(roleTourId)) {
      setTourAutoChecked((prev) => ({ ...prev, [roleTourId]: true }));
      return;
    }
    setTourAutoChecked((prev) => ({ ...prev, [roleTourId]: true }));
    const timer = window.setTimeout(() => {
      setActiveTourRole(roleTourId);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [profile, isSuspended, mode, isSuperAdmin, isAdmin, studentOnboardingDone, completedTours, tourAutoChecked]);

  const handleTourDismiss = useCallback(
    async (roleId: TourRoleId) => {
      setActiveTourRole(null);
      if (!profile) return;
      const next = Array.from(new Set([...completedTours, roleId]));
      setCompletedTours(next);
      try {
        await markUserTourCompleted(profile.uid, roleId, completedTours);
      } catch (err) {
        console.error('Failed to save walkthrough completion:', err);
      }
    },
    [profile, completedTours],
  );

  const handleReplayTour = useCallback(() => {
    const roleTourId = resolveTourRole(mode, isSuperAdmin, isAdmin);
    setActiveTourRole(roleTourId);
  }, [mode, isSuperAdmin, isAdmin]);

  const handleOpenProfile = useCallback(() => {
    setMode('student');
    setProfileOpenSignal((n) => n + 1);
  }, []);

  const handleUserProfileChange = useCallback((patch: Partial<UserProfile>) => {
    setProfile((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    setAuthStatus(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      console.error('Sign-in failed:', err);
      setAuthError('Google sign-in was cancelled or blocked. Please allow popups and try again.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    setSigningIn(true);
    setAuthError(null);
    setAuthStatus(null);
    try {
      await signInWithEmail(email, password);
    } catch (err) {
      console.error('Email sign-in failed:', err);
      setAuthError(mapAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleEmailSignUp = async (displayName: string, email: string, password: string) => {
    setSigningIn(true);
    setAuthError(null);
    setAuthStatus(null);
    try {
      await signUpWithEmail(displayName, email, password);
      setAuthStatus('Account created. A verification link has been sent to your email address.');
    } catch (err) {
      console.error('Email sign-up failed:', err);
      setAuthError(mapAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handlePasswordReset = async (email: string) => {
    setSigningIn(true);
    setAuthError(null);
    setAuthStatus(null);
    try {
      await resetPasswordEmail(email);
      setAuthStatus('If an account exists for that email, a password reset link has been sent.');
    } catch (err) {
      console.error('Password reset failed:', err);
      setAuthError(mapAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleResendVerification = async () => {
    setSigningIn(true);
    setAuthError(null);
    setAuthStatus(null);
    try {
      await sendVerificationEmail();
      setAuthStatus('Verification email sent. Check your inbox and spam folder.');
    } catch (err) {
      console.error('Resend verification failed:', err);
      setAuthError(mapAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleRefreshVerification = async () => {
    if (!auth.currentUser) return;
    setSigningIn(true);
    setAuthError(null);
    setAuthStatus(null);
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      if (auth.currentUser.emailVerified) {
        const res = await ensureUserProfile({
          uid: auth.currentUser.uid,
          email: auth.currentUser.email,
          displayName: auth.currentUser.displayName,
          emailVerified: true,
        });
        setUnverifiedEmail(null);
        setProfile(res.profile);
        setIsAdmin(res.isAdmin);
        setIsSuperAdmin(res.isSuperAdmin);
        setIsSuspended(res.isSuspended);
        setAdminPermissions(res.permissions);
        setCompletedTours(Array.isArray(res.profile.completedTours) ? res.profile.completedTours : []);
        if (res.profile.themePreference) {
          hydrateAccountTheme(res.profile.themePreference);
        }
        setMode(
          res.isSuperAdmin
            ? 'super_admin'
            : res.isAdmin
              ? 'admin'
              : isStaffRole(res.profile.primaryRole)
                ? 'staff'
                : 'student',
        );
        if (!res.isSuspended) {
          void loadMaintenanceNotice();
        }
      } else {
        setAuthError('Your email address is not verified yet. Open the link in your inbox and try again.');
      }
    } catch (err) {
      console.error('Verification refresh failed:', err);
      setAuthError('Unable to check verification status right now. Please try again.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await logOut();
      setAuthStatus(null);
      setAuthError(null);
      setActiveTourRole(null);
    } catch (err) {
      console.error('Sign-out failed:', err);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[var(--fc-canvas)] flex flex-col items-center justify-center gap-3">
        <GraduationCap className="w-7 h-7" style={{ color: 'var(--fc-gold)' }} aria-hidden="true" />
        <p className="text-sm text-[var(--fc-ink-muted)]">Loading FIRST CLASS workspace...</p>
      </div>
    );
  }

  if (unverifiedEmail) {
    return (
      <div className="min-h-screen bg-[var(--fc-canvas)] flex items-center justify-center p-6">
        <div className="max-w-md w-full fc-card p-6 sm:p-7 space-y-4">
          <div>
            <p className="text-xs font-medium" style={{ color: 'var(--fc-gold-ink)' }}>
              FIRST CLASS · Email Verification Required
            </p>
            <h1 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-1">
              Verify your email address
            </h1>
          </div>
          <p className="text-sm text-[var(--fc-ink-secondary)] leading-relaxed">
            Before accessing protected workspace records, click the verification link sent to{' '}
            <span className="font-medium text-[var(--fc-ink)]">{unverifiedEmail}</span>.
          </p>
          {authError ? (
            <div className="p-3 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
              {authError}
            </div>
          ) : null}
          {authStatus ? (
            <div className="p-3 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-xs text-[var(--fc-forest-ink)]" role="status">
              {authStatus}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void handleRefreshVerification()}
              disabled={signingIn}
              className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-60 cursor-pointer"
            >
              {signingIn ? 'Checking...' : "I've verified — refresh"}
            </button>
            <button
              type="button"
              onClick={() => void handleResendVerification()}
              disabled={signingIn}
              className="px-4 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] disabled:opacity-60 cursor-pointer"
            >
              Resend email
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="px-3 py-2 text-xs font-medium text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <LandingAuth
        onSignIn={handleSignIn}
        onEmailSignIn={handleEmailSignIn}
        onEmailSignUp={handleEmailSignUp}
        onPasswordReset={handlePasswordReset}
        signingIn={signingIn}
        errorMessage={authError}
        statusMessage={authStatus}
      />
    );
  }

  if (isSuspended) {
    return (
      <div className="min-h-screen bg-[var(--fc-canvas)] flex items-center justify-center p-6">
        <div className="max-w-md w-full fc-card border-[var(--fc-danger-border)] p-6 sm:p-7 space-y-4">
          <div>
            <p className="text-xs font-medium text-[var(--fc-danger-ink)]">
              FIRST CLASS · Account Access Restricted
            </p>
            <h1 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-1">
              Your account has been suspended
            </h1>
          </div>
          <p className="text-sm text-[var(--fc-ink-secondary)] leading-relaxed">
            Access for <span className="font-medium text-[var(--fc-ink)]">{profile.email}</span> is currently suspended by a platform administrator. Contact your programme administrator or support team if you believe this is an error.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="px-4 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navLinkClass = (active: boolean) =>
    `text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 ${
      active ? 'opacity-100' : 'opacity-75 hover:opacity-100 border-transparent'
    }`;

  const roleBadgeLabel = isSuperAdmin
    ? 'Super Admin'
    : isAdmin
      ? 'Administrator'
      : ROLE_LABELS[profile.primaryRole];

  return (
    <div className="min-h-screen bg-[var(--fc-canvas)] text-[var(--fc-ink)] flex flex-col">
      {/* 3-zone Top Bar Contract — adapts cleanly across Signature (Midnight Navy), Light, and Dark */}
      <header
        className="sticky top-0 z-30 border-b"
        style={{
          backgroundColor: 'var(--fc-header-bg)',
          borderColor: 'var(--fc-header-border)',
          color: 'var(--fc-header-ink)',
        }}
      >
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <span className="font-display text-lg font-semibold tracking-tight whitespace-nowrap shrink-0 inline-flex items-center gap-2">
            <GraduationCap className="w-5 h-5 shrink-0" style={{ color: 'var(--fc-gold)' }} aria-hidden="true" />
            FIRST CLASS
          </span>

          <nav
            aria-label="Primary workspace switcher"
            className="flex items-center gap-4 sm:gap-6 overflow-x-auto"
          >
            {isSuperAdmin ? (
              <>
                <button
                  type="button"
                  onClick={() => setMode('super_admin')}
                  className={navLinkClass(mode === 'super_admin')}
                  style={{
                    color: 'var(--fc-header-ink)',
                    borderColor: mode === 'super_admin' ? 'var(--fc-header-active-underline)' : 'transparent',
                  }}
                >
                  Control Centre
                </button>
                <button
                  type="button"
                  onClick={() => setMode('admin')}
                  className={navLinkClass(mode === 'admin')}
                  style={{
                    color: 'var(--fc-header-ink)',
                    borderColor: mode === 'admin' ? 'var(--fc-header-active-underline)' : 'transparent',
                  }}
                >
                  Programme Studio
                </button>
                <button
                  type="button"
                  onClick={() => setMode('student')}
                  className={navLinkClass(mode === 'student')}
                  style={{
                    color: 'var(--fc-header-ink)',
                    borderColor: mode === 'student' ? 'var(--fc-header-active-underline)' : 'transparent',
                  }}
                >
                  Student View
                </button>
              </>
            ) : isAdmin ? (
              <>
                <button
                  type="button"
                  onClick={() => setMode('admin')}
                  className={navLinkClass(mode === 'admin')}
                  style={{
                    color: 'var(--fc-header-ink)',
                    borderColor: mode === 'admin' ? 'var(--fc-header-active-underline)' : 'transparent',
                  }}
                >
                  Programme Studio
                </button>
                <button
                  type="button"
                  onClick={() => setMode('student')}
                  className={navLinkClass(mode === 'student')}
                  style={{
                    color: 'var(--fc-header-ink)',
                    borderColor: mode === 'student' ? 'var(--fc-header-active-underline)' : 'transparent',
                  }}
                >
                  Student View
                </button>
              </>
            ) : isStaffRole(profile.primaryRole) ? (
              <>
                <button
                  type="button"
                  onClick={() => setMode('staff')}
                  className={navLinkClass(mode === 'staff')}
                  style={{
                    color: 'var(--fc-header-ink)',
                    borderColor: mode === 'staff' ? 'var(--fc-header-active-underline)' : 'transparent',
                  }}
                >
                  Academic Coach
                </button>
                <button
                  type="button"
                  onClick={() => setMode('student')}
                  className={navLinkClass(mode === 'student')}
                  style={{
                    color: 'var(--fc-header-ink)',
                    borderColor: mode === 'student' ? 'var(--fc-header-active-underline)' : 'transparent',
                  }}
                >
                  My Learning
                </button>
              </>
            ) : (
              <span
                className="text-sm font-medium whitespace-nowrap shrink-0"
                style={{ color: 'var(--fc-header-muted)' }}
              >
                Academic Workspace
              </span>
            )}
          </nav>

          <AppearanceMenu
            profile={profile}
            roleBadgeLabel={roleBadgeLabel}
            onOpenProfile={handleOpenProfile}
            onReplayTour={handleReplayTour}
            onSignOut={() => void handleSignOut()}
          />
        </div>
      </header>

      {maintenanceNotice?.active && !isSuperAdmin ? (
        <div
          role="status"
          className="bg-[var(--fc-warn-bg)] border-b border-[var(--fc-warn-border)] px-6 py-2.5 text-center text-xs font-medium text-[var(--fc-warn-ink)]"
        >
          {maintenanceNotice.message}
        </div>
      ) : null}

      <main className="flex-1">
        {mode === 'super_admin' && isSuperAdmin ? (
          <SuperAdminConsole actor={profile} />
        ) : mode === 'admin' && isAdmin ? (
          <AdminStudio
            actor={profile}
            isSuperAdmin={isSuperAdmin}
            permissions={adminPermissions}
          />
        ) : mode === 'staff' && isStaffRole(profile.primaryRole) ? (
          <StaffWorkspace user={profile} />
        ) : (
          <StudentWorkspace
            user={profile}
            profileOpenSignal={profileOpenSignal}
            onUserProfileChange={handleUserProfileChange}
            onSignOut={() => void handleSignOut()}
            onOnboardingReady={(ready) => setStudentOnboardingDone(ready)}
          />
        )}
      </main>

      <GuidedTour
        roleId={activeTourRole ?? resolveTourRole(mode, isSuperAdmin, isAdmin)}
        open={activeTourRole !== null}
        onComplete={(rid) => void handleTourDismiss(rid)}
        onSkip={(rid) => void handleTourDismiss(rid)}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
