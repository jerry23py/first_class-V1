import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Compass, LogOut, Palette, User } from 'lucide-react';
import { APP_THEME_OPTIONS, useTheme, type AppTheme } from '../../context/ThemeContext.tsx';
import { ROLE_LABELS, type UserProfile } from '../../types/domain.ts';
import { UserAvatar } from './DesignPrimitives.tsx';

interface AppearanceMenuProps {
  profile: UserProfile;
  roleBadgeLabel?: string;
  onOpenProfile?: () => void;
  onReplayTour?: () => void;
  onSignOut: () => void;
}

/**
 * Compact header account + appearance menu preserving the 3-zone Top Bar Contract.
 * Houses theme switching (Signature default, Light, Dark), Help / Replay Tour, and Sign out.
 */
export function AppearanceMenu({
  profile,
  roleBadgeLabel,
  onOpenProfile,
  onReplayTour,
  onSignOut,
}: AppearanceMenuProps) {
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const activeLabel = APP_THEME_OPTIONS.find((t) => t.id === theme)?.shortLabel ?? 'Signature';

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Account and appearance settings"
        className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap border"
        style={{
          color: 'var(--fc-header-ink)',
          borderColor: 'var(--fc-header-border)',
          backgroundColor: 'var(--fc-header-hover)',
        }}
      >
        <UserAvatar name={profile.displayName} photoUrl={profile.photoUrl} size="xs" />
        <span className="hidden sm:inline max-w-[130px] truncate">{profile.displayName}</span>
        <span className="hidden md:inline opacity-70">· {activeLabel}</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-72 rounded-xl border p-3 space-y-3 z-50"
          style={{
            backgroundColor: 'var(--fc-surface-elevated)',
            borderColor: 'var(--fc-border-strong)',
            boxShadow: 'var(--fc-shadow-overlay)',
            color: 'var(--fc-ink)',
          }}
        >
          <div className="px-2 pb-2.5 border-b border-[var(--fc-border)] flex items-center gap-2.5">
            <UserAvatar name={profile.displayName} photoUrl={profile.photoUrl} size="md" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--fc-ink)] truncate">
                {profile.displayName}
              </p>
              <p className="text-xs text-[var(--fc-ink-muted)] truncate">{profile.email}</p>
              <p className="text-[11px] font-medium mt-0.5" style={{ color: 'var(--fc-gold-ink)' }}>
                {roleBadgeLabel ?? ROLE_LABELS[profile.primaryRole]}
              </p>
            </div>
          </div>

          {onOpenProfile ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenProfile();
              }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium hover:bg-[var(--fc-surface-muted)] transition-colors cursor-pointer border border-[var(--fc-border)]"
              style={{ color: 'var(--fc-ink)' }}
            >
              <User className="w-4 h-4 shrink-0" style={{ color: 'var(--fc-gold-ink)' }} aria-hidden="true" />
              Profile &amp; Personal Settings
            </button>
          ) : null}

          <div className="space-y-1.5 px-1">
            <p className="px-1 text-[11px] font-medium text-[var(--fc-ink-muted)] inline-flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5" aria-hidden="true" />
              Appearance Theme
            </p>
            {APP_THEME_OPTIONS.map((option) => {
              const selected = theme === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => setTheme(option.id)}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer border"
                  style={{
                    backgroundColor: selected ? 'var(--fc-surface-muted)' : 'transparent',
                    borderColor: selected ? 'var(--fc-gold)' : 'transparent',
                    color: 'var(--fc-ink)',
                  }}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className="flex items-center -space-x-1 shrink-0" aria-hidden="true">
                      {option.swatches.map((color, idx) => (
                        <span
                          key={idx}
                          className="w-3.5 h-3.5 rounded-full border border-black/20"
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </span>
                    <span className="text-xs font-medium truncate">{option.label}</span>
                  </span>
                  {selected ? (
                    <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fc-gold-ink)' }} aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-[var(--fc-border)] space-y-1 px-1">
            {onReplayTour ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onReplayTour();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] transition-colors cursor-pointer"
              >
                <Compass className="w-4 h-4 shrink-0" style={{ color: 'var(--fc-gold-ink)' }} aria-hidden="true" />
                Replay guided tour
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium hover:bg-[var(--fc-danger-bg)] transition-colors cursor-pointer"
              style={{ color: 'var(--fc-danger-ink)' }}
            >
              <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Compact inline theme switcher for Appearance Settings and Landing page.
 */
export function ThemeSwitcherBar({ className = '' }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  return (
    <div
      role="group"
      aria-label="Select colour theme"
      className={`inline-flex items-center gap-1 p-1 rounded-lg border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] ${className}`}
    >
      {APP_THEME_OPTIONS.map((opt) => {
        const active = theme === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            onClick={() => setTheme(opt.id as AppTheme)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap"
            style={
              active
                ? {
                    backgroundColor: 'var(--fc-surface)',
                    color: 'var(--fc-ink)',
                    boxShadow: 'var(--fc-shadow-card)',
                  }
                : { color: 'var(--fc-ink-muted)' }
            }
          >
            <span
              className="w-2.5 h-2.5 rounded-full border border-black/20 shrink-0"
              style={{ backgroundColor: opt.swatches[0] }}
              aria-hidden="true"
            />
            {opt.shortLabel}
          </button>
        );
      })}
    </div>
  );
}
