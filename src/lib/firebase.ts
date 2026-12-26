import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  linkWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { OperationType } from '../types/domain.ts';
import { isTransientFirebaseNetworkError } from './firebaseRetry.ts';

export { isTransientFirebaseNetworkError };

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export async function signUpWithEmail(displayName: string, email: string, password: string) {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const trimmedName = displayName.trim();
  if (trimmedName) {
    await updateProfile(credential.user, { displayName: trimmedName });
  }
  await sendEmailVerification(credential.user);
  return credential;
}

export const signInWithEmail = (email: string, password: string) =>
  signInWithEmailAndPassword(auth, email.trim(), password);

export const sendVerificationEmail = async () => {
  if (!auth.currentUser) {
    throw new Error('No active signed-in account.');
  }
  await sendEmailVerification(auth.currentUser);
};

export const resetPasswordEmail = (email: string) =>
  sendPasswordResetEmail(auth, email.trim());

export const logOut = () => signOut(auth);

export function getCurrentAuthProviderIds(): string[] {
  return (auth.currentUser?.providerData ?? []).map((p) => p.providerId);
}

/**
 * Re-authenticates the currently signed-in user before sensitive governance actions.
 * Supports Google popup accounts and Email/Password credential accounts.
 */
export async function reauthenticateCurrentUser(password?: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to confirm this sensitive action.');
  }
  const providers = getCurrentAuthProviderIds();
  if (providers.includes('password')) {
    if (!user.email || !password || password.length < 1) {
      throw new Error('Enter your current password to confirm this action.');
    }
    const credential = EmailAuthProvider.credential(user.email, password);
    await reauthenticateWithCredential(user, credential);
    return;
  }
  await reauthenticateWithPopup(user, googleAuthProvider);
}

export interface AccountSessionSummary {
  emailVerified: boolean;
  providerIds: string[];
  hasPasswordProvider: boolean;
  createdAt?: string | null;
  lastSignInAt?: string | null;
}

/**
 * Returns non-sensitive account/session metadata from Firebase Auth.
 * Never exposes tokens, password hashes, or credentials.
 */
export function getCurrentSessionSummary(): AccountSessionSummary | null {
  const user = auth.currentUser;
  if (!user) return null;
  const providerIds = (user.providerData ?? []).map((p) => p.providerId);
  return {
    emailVerified: Boolean(user.emailVerified),
    providerIds,
    hasPasswordProvider: providerIds.includes('password'),
    createdAt: user.metadata?.creationTime ?? null,
    lastSignInAt: user.metadata?.lastSignInTime ?? null,
  };
}

/**
 * Changes the signed-in user's password after re-authenticating with their current password.
 */
export async function changeCurrentUserPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('You must be signed in with an email/password account to change your password.');
  }
  const providers = getCurrentAuthProviderIds();
  if (!providers.includes('password')) {
    throw new Error('This account uses external sign-in (such as Google). Manage your password through that provider.');
  }
  if (!currentPassword) {
    throw new Error('Enter your current password.');
  }
  if (newPassword.length < 8) {
    throw new Error('Choose a new password with at least 8 characters.');
  }
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}

/**
 * Links an email/password credential to a Google Sign-In account so the user can
 * sign in with either Google or their email and password.
 * Re-authenticates via Google popup automatically if Firebase requires a recent sign-in.
 */
export async function linkPasswordToCurrentUser(
  newPassword: string,
): Promise<AccountSessionSummary | null> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('You must be signed in with an account email to set up a password.');
  }
  const providers = getCurrentAuthProviderIds();
  if (providers.includes('password')) {
    throw new Error('A password is already set for this account. Use Update password instead.');
  }
  if (newPassword.length < 8) {
    throw new Error('Choose a password with at least 8 characters.');
  }

  const credential = EmailAuthProvider.credential(user.email, newPassword);
  try {
    await linkWithCredential(user, credential);
  } catch (err) {
    const code =
      typeof (err as { code?: unknown })?.code === 'string'
        ? (err as { code: string }).code
        : '';
    if (code === 'auth/requires-recent-login') {
      await reauthenticateWithPopup(user, googleAuthProvider);
      await linkWithCredential(user, credential);
    } else {
      throw err;
    }
  }

  await user.reload().catch(() => {
    // Keep existing linked state if reload hits a transient network error.
  });
  await user.getIdToken(true).catch(() => {
    // Allow auth token refresh to recover on the next online request.
  });
  return getCurrentSessionSummary();
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
