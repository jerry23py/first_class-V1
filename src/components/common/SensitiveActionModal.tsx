import { useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { auditReasonSchema } from '../../domain/superAdminEngine.ts';
import { getCurrentAuthProviderIds, reauthenticateCurrentUser } from '../../lib/firebase.ts';

interface SensitiveActionModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  requireReauth?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

/**
 * Confirmation modal for sensitive governance actions.
 * Enforces a mandatory audit reason and live Firebase re-authentication.
 */
export function SensitiveActionModal({
  open,
  title,
  description,
  confirmLabel,
  tone = 'primary',
  requireReauth = true,
  onCancel,
  onConfirm,
}: SensitiveActionModalProps) {
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const usesPasswordProvider = getCurrentAuthProviderIds().includes('password');

  const handleClose = () => {
    if (submitting) return;
    setReason('');
    setPassword('');
    setErrorMsg(null);
    onCancel();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedReason = auditReasonSchema.safeParse(reason);
    if (!parsedReason.success) {
      setErrorMsg(parsedReason.error.issues[0]?.message ?? 'Provide a valid audit reason.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (requireReauth) {
        await reauthenticateCurrentUser(usesPasswordProvider ? password : undefined);
      }
      await onConfirm(parsedReason.data);
      setReason('');
      setPassword('');
    } catch (err) {
      const code =
        typeof (err as { code?: unknown })?.code === 'string'
          ? (err as { code: string }).code
          : '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setErrorMsg('Re-authentication failed. Check your password and try again.');
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setErrorMsg('Google re-authentication popup was closed before confirming.');
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Unable to complete this sensitive action. Please try again.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#141A21]/45 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sensitive-action-title"
    >
      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg max-w-md w-full p-6 shadow-lg space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert
              className={`w-5 h-5 mt-0.5 shrink-0 ${tone === 'danger' ? 'text-[var(--fc-danger-ink)]' : 'text-[var(--fc-accent-text)]'}`}
              aria-hidden="true"
            />
            <div>
              <h2 id="sensitive-action-title" className="text-base font-semibold text-[var(--fc-ink)]">
                {title}
              </h2>
              <p className="text-xs text-[var(--fc-ink-secondary)] mt-1 leading-relaxed">{description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close confirmation dialog"
            className="text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label
              htmlFor="sensitive-audit-reason"
              className="block text-xs font-medium text-[var(--fc-ink)] mb-1"
            >
              Reason for audit trail <span className="text-[var(--fc-danger-ink)]">*</span>
            </label>
            <textarea
              id="sensitive-audit-reason"
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Briefly document why this change is authorized..."
              className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md text-[var(--fc-ink)] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[var(--fc-accent)]"
            />
          </div>

          {requireReauth ? (
            usesPasswordProvider ? (
              <div>
                <label
                  htmlFor="sensitive-reauth-password"
                  className="block text-xs font-medium text-[var(--fc-ink)] mb-1"
                >
                  Confirm your current password <span className="text-[var(--fc-danger-ink)]">*</span>
                </label>
                <input
                  id="sensitive-reauth-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md text-[var(--fc-ink)] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[var(--fc-accent)]"
                />
              </div>
            ) : (
              <p className="text-[11px] text-[var(--fc-ink-secondary)] bg-[var(--fc-canvas)] border border-[var(--fc-border)] rounded-md p-2.5">
                Clicking <strong>{confirmLabel}</strong> will prompt a Google re-authentication
                check to verify your identity before recording this action.
              </p>
            )
          ) : null}

          {errorMsg ? (
            <div
              className="p-2.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]"
              role="alert"
            >
              {errorMsg}
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={handleClose}
              className="px-3.5 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`px-4 py-2 text-xs font-medium text-[var(--fc-accent-ink)] rounded-md disabled:opacity-60 cursor-pointer ${
                tone === 'danger'
                  ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                  : 'bg-[var(--fc-accent)] hover:bg-[var(--fc-accent-hover)]'
              }`}
            >
              {submitting ? 'Verifying...' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
