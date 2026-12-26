import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, X } from 'lucide-react';
import { ROLE_TOURS, type TourRoleId, type TourStep } from '../../domain/tourDefinitions.ts';

interface GuidedTourProps {
  roleId: TourRoleId;
  open: boolean;
  onComplete: (roleId: TourRoleId) => void;
  onSkip: (roleId: TourRoleId) => void;
}

/**
 * Friendly, non-blocking, mobile-responsive interactive walkthrough.
 * - Highlights matching `[data-tour="..."]` elements smoothly when present.
 * - Falls back cleanly to a centered compact card if a step target isn't mounted.
 * - Supports Next, Previous, Skip, Progress indicator, Finish, and Escape key.
 */
export function GuidedTour({ roleId, open, onComplete, onSkip }: GuidedTourProps) {
  const tour = ROLE_TOURS[roleId];
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

  const steps: TourStep[] = useMemo(() => tour?.steps ?? [], [tour]);
  const currentStep = steps[stepIndex] ?? null;

  useEffect(() => {
    if (open) {
      setStepIndex(0);
    }
  }, [open, roleId]);

  // Clear highlight attributes on unmount or step change
  useEffect(() => {
    if (!open || !currentStep?.target) {
      setTargetRect(null);
      return;
    }

    const el = document.querySelector<HTMLElement>(`[data-tour="${currentStep.target}"]`);
    if (!el) {
      setTargetRect(null);
      return;
    }

    el.setAttribute('data-tour-active', 'true');
    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });

    const updateRect = () => {
      setTargetRect(el.getBoundingClientRect());
    };
    updateRect();
    const t = window.setTimeout(updateRect, 260);
    window.addEventListener('resize', updateRect);
    window.addEventListener('scroll', updateRect, true);

    return () => {
      window.clearTimeout(t);
      el.removeAttribute('data-tour-active');
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('scroll', updateRect, true);
    };
  }, [open, currentStep]);

  // Keyboard navigation
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onSkip(roleId);
      } else if (event.key === 'ArrowRight') {
        if (stepIndex < steps.length - 1) setStepIndex((i) => i + 1);
      } else if (event.key === 'ArrowLeft') {
        if (stepIndex > 0) setStepIndex((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, roleId, stepIndex, steps.length, onSkip]);

  if (!open || !currentStep || steps.length === 0) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;
  const progressPct = Math.round(((stepIndex + 1) / steps.length) * 100);

  // Compute safe desktop positioning without clipping off-screen; mobile pins comfortably at bottom.
  const desktopCardStyle = (() => {
    if (typeof window === 'undefined' || window.innerWidth < 768 || !targetRect) {
      return undefined;
    }
    const cardW = 360;
    const margin = 16;
    let left = targetRect.left + targetRect.width / 2 - cardW / 2;
    left = Math.max(margin, Math.min(window.innerWidth - cardW - margin, left));

    const spaceBelow = window.innerHeight - targetRect.bottom;
    const placeBelow = spaceBelow >= 240;
    const top = placeBelow
      ? Math.min(window.innerHeight - 250, targetRect.bottom + 14)
      : Math.max(margin, targetRect.top - 220);

    return { top: `${top}px`, left: `${left}px`, width: `${cardW}px` };
  })();

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="fc-tour-title"
      className="fixed inset-0 z-50 pointer-events-none"
    >
      {/* Light non-blocking backdrop click-through dismissal layer */}
      <div
        className="absolute inset-0 pointer-events-auto"
        style={{ backgroundColor: 'rgba(14, 23, 38, 0.34)' }}
        onClick={() => onSkip(roleId)}
        aria-hidden="true"
      />

      <div
        style={desktopCardStyle}
        className={`pointer-events-auto fixed z-50 rounded-xl border p-5 space-y-3.5 ${
          desktopCardStyle
            ? ''
            : 'bottom-4 left-1/2 -translate-x-1/2 w-[calc(100vw-24px)] max-w-[400px]'
        }`}
        data-testid="guided-tour-card"
      >
        {/* Solid surface styled with CSS tokens */}
        <div
          aria-hidden="true"
          className="absolute inset-0 rounded-xl border -z-10"
          style={{
            backgroundColor: 'var(--fc-surface-elevated)',
            borderColor: 'var(--fc-gold)',
            boxShadow: 'var(--fc-shadow-overlay)',
          }}
        />

        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'var(--fc-gold-soft)',
                color: 'var(--fc-gold-ink)',
              }}
            >
              <Compass className="w-4 h-4" aria-hidden="true" />
            </span>
            <p className="text-xs font-medium text-[var(--fc-ink-muted)] truncate">
              {tour.label} · Step {stepIndex + 1} of {steps.length}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSkip(roleId)}
            aria-label="Skip walkthrough"
            className="p-1 rounded-md text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-1.5">
          <h3 id="fc-tour-title" className="font-display text-lg font-semibold text-[var(--fc-ink)]">
            {currentStep.title}
          </h3>
          <p className="text-sm text-[var(--fc-ink-secondary)] leading-relaxed">
            {currentStep.body}
          </p>
        </div>

        {/* Hairline progress indicator */}
        <div
          className="h-1.5 w-full rounded-full overflow-hidden"
          style={{ backgroundColor: 'var(--fc-surface-muted)' }}
          aria-hidden="true"
        >
          <div
            className="h-full transition-all duration-200"
            style={{
              width: `${progressPct}%`,
              backgroundColor: 'var(--fc-gold)',
            }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => onSkip(roleId)}
            className="text-xs font-medium text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] cursor-pointer whitespace-nowrap"
          >
            Skip tour
          </button>

          <div className="flex items-center gap-2">
            {!isFirst ? (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer whitespace-nowrap"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Previous
              </button>
            ) : null}

            {isLast ? (
              <button
                type="button"
                onClick={() => onComplete(roleId)}
                className="inline-flex items-center gap-1 px-4 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--fc-accent)',
                  color: 'var(--fc-accent-ink)',
                }}
              >
                Finish
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.min(steps.length - 1, i + 1))}
                className="inline-flex items-center gap-1 px-4 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--fc-accent)',
                  color: 'var(--fc-accent-ink)',
                }}
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
