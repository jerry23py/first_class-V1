import { useState, type ReactNode } from 'react';
import { AlertCircle, BookOpen, CheckCircle2, Clock, Info, Lock, XCircle } from 'lucide-react';
import heroCampusImg from '../../assets/images/first_class_hero_campus_1797768664040.jpg';
import campusBannerImg from '../../assets/images/fc_campus_banner_1797984911481.jpg';
import libraryStudyImg from '../../assets/images/fc_library_study_1797984911352.jpg';
import onboardingHallImg from '../../assets/images/fc_onboarding_hall_1797984911378.jpg';
import graduationCrestImg from '../../assets/images/fc_graduation_crest_1797984912108.jpg';
import emptyBooksImg from '../../assets/images/fc_empty_books_1797984911419.jpg';

export const FC_IMAGERY = {
  heroCampus: heroCampusImg,
  campusBanner: campusBannerImg,
  libraryStudy: libraryStudyImg,
  onboardingHall: onboardingHallImg,
  graduationCrest: graduationCrestImg,
  emptyBooks: emptyBooksImg,
};

interface AcademicBannerProps {
  image: string;
  imageAlt: string;
  kicker?: string;
  title: string;
  subtitle?: string;
  rightSlot?: ReactNode;
  compact?: boolean;
  dataTour?: string;
  className?: string;
}

/**
 * Editorial atmospheric banner used strictly on welcome, intro, onboarding,
 * programme, and achievement areas — never behind tables or dense cards.
 * Applies a measured Midnight Navy contrast scrim so text stays >= 4.5:1 across all 3 themes.
 */
export function AcademicBanner({
  image,
  imageAlt,
  kicker,
  title,
  subtitle,
  rightSlot,
  compact = false,
  dataTour,
  className = '',
}: AcademicBannerProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <section
      data-tour={dataTour}
      className={`relative overflow-hidden rounded-xl border fc-signature-ring ${className}`}
      style={{
        borderColor: 'var(--fc-banner-border)',
        backgroundColor: '#14243B',
      }}
    >
      {!imgFailed ? (
        <img
          src={image}
          alt={imageAlt}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
      ) : null}

      {/* Measured contrast scrim for guaranteed WCAG AA legibility */}
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{ background: 'var(--fc-scrim)' }}
      />

      {/* Subtle gold architectural accent rule along top edge */}
      <div
        aria-hidden="true"
        className="absolute top-0 left-0 right-0 h-[2px]"
        style={{
          background: 'linear-gradient(90deg, #C7A66A 0%, rgba(199,166,106,0.2) 60%, transparent 100%)',
        }}
      />

      <div
        className={`relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6 ${
          compact ? 'px-5 py-5 sm:px-7 sm:py-6' : 'px-6 py-7 sm:px-9 sm:py-9'
        }`}
      >
        <div className="max-w-2xl space-y-2">
          {kicker ? (
            <p className="text-xs font-medium tracking-wide text-[#DFC38D]">
              {kicker}
            </p>
          ) : null}
          <h1
            className={`font-display font-semibold text-[#F5F2EA] leading-[1.12] ${
              compact ? 'text-2xl sm:text-[1.75rem]' : 'text-2xl sm:text-4xl'
            }`}
          >
            {title}
          </h1>
          {subtitle ? (
            <p className="text-sm sm:text-[15px] text-[#DCE4EE] leading-relaxed max-w-[60ch]">
              {subtitle}
            </p>
          ) : null}
        </div>
        {rightSlot ? <div className="shrink-0">{rightSlot}</div> : null}
      </div>
    </section>
  );
}

interface AcademicEmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
  showImage?: boolean;
  className?: string;
}

export function AcademicEmptyState({
  title,
  description,
  action,
  showImage = true,
  className = '',
}: AcademicEmptyStateProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      className={`fc-card p-6 sm:p-8 flex flex-col sm:flex-row items-center gap-6 text-center sm:text-left ${className}`}
    >
      {showImage ? (
        <div className="w-28 h-24 sm:w-36 sm:h-28 rounded-lg overflow-hidden shrink-0 border border-[var(--fc-border)] bg-[var(--fc-surface-muted)] flex items-center justify-center">
          {!imgFailed ? (
            <img
              src={FC_IMAGERY.emptyBooks}
              alt="Stack of hardcover academic books on a quiet study desk"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <BookOpen className="w-8 h-8 text-[var(--fc-ink-muted)]" aria-hidden="true" />
          )}
        </div>
      ) : null}
      <div className="space-y-2 max-w-xl">
        <h3 className="font-display text-lg font-semibold text-[var(--fc-ink)]">{title}</h3>
        <p className="text-sm text-[var(--fc-ink-secondary)] leading-relaxed">{description}</p>
        {action ? <div className="pt-2">{action}</div> : null}
      </div>
    </div>
  );
}

export type StatusTone = 'success' | 'warning' | 'danger' | 'locked' | 'info' | 'neutral';

interface StatusBadgeProps {
  tone: StatusTone;
  label: string;
  className?: string;
}

/**
 * Accessible status indicator — never communicates state by color alone.
 * Always pairs an explicit icon + visible text label + theme-aware contrast colors.
 */
export function StatusBadge({ tone, label, className = '' }: StatusBadgeProps) {
  const styles: Record<StatusTone, { bg: string; border: string; text: string; Icon: typeof Info }> = {
    success: {
      bg: 'var(--fc-forest-bg)',
      border: 'var(--fc-forest-border)',
      text: 'var(--fc-forest-ink)',
      Icon: CheckCircle2,
    },
    warning: {
      bg: 'var(--fc-warn-bg)',
      border: 'var(--fc-warn-border)',
      text: 'var(--fc-warn-ink)',
      Icon: Clock,
    },
    danger: {
      bg: 'var(--fc-danger-bg)',
      border: 'var(--fc-danger-border)',
      text: 'var(--fc-danger-ink)',
      Icon: XCircle,
    },
    locked: {
      bg: 'var(--fc-surface-muted)',
      border: 'var(--fc-border-strong)',
      text: 'var(--fc-ink-muted)',
      Icon: Lock,
    },
    info: {
      bg: 'var(--fc-surface-tint)',
      border: 'var(--fc-border-strong)',
      text: 'var(--fc-accent-text)',
      Icon: AlertCircle,
    },
    neutral: {
      bg: 'var(--fc-surface-muted)',
      border: 'var(--fc-border)',
      text: 'var(--fc-ink-secondary)',
      Icon: Info,
    },
  };

  const s = styles[tone];
  const Icon = s.Icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium whitespace-nowrap ${className}`}
      style={{
        backgroundColor: s.bg,
        borderColor: s.border,
        color: s.text,
      }}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

interface UserAvatarProps {
  name: string;
  photoUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'FC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function UserAvatar({ name, photoUrl, size = 'sm', className = '' }: UserAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const safeSrc =
    photoUrl && (photoUrl.startsWith('/api/profile/avatar/') || photoUrl.startsWith('https://'))
      ? photoUrl
      : null;
  const showImage = Boolean(safeSrc && failedUrl !== safeSrc);

  const dims: Record<NonNullable<UserAvatarProps['size']>, string> = {
    xs: 'w-6 h-6 text-[10px]',
    sm: 'w-8 h-8 text-xs',
    md: 'w-11 h-11 text-sm',
    lg: 'w-16 h-16 text-lg',
    xl: 'w-20 h-20 text-xl',
  };

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 font-semibold select-none border ${dims[size]} ${className}`}
      style={{
        backgroundColor: 'var(--fc-accent)',
        color: 'var(--fc-gold)',
        borderColor: 'var(--fc-border-strong)',
      }}
      aria-hidden={showImage ? undefined : 'true'}
    >
      {showImage ? (
        <img
          src={safeSrc ?? undefined}
          alt={`${name} profile photograph`}
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(safeSrc)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span>{getInitials(name)}</span>
      )}
    </span>
  );
}
