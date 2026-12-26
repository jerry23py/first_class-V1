import { useMemo, useState } from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';

interface ProgressRingProps {
  percent: number | null;
  valueLabel: string;
  caption: string;
  subCaption?: string;
  size?: number;
  strokeWidth?: number;
}

/**
 * Accessible SVG progress ring compatible with all FIRST CLASS themes.
 * Uses CSS variables only so Signature, Light, and Dark modes render cleanly.
 * Never fakes a zero percentage when percent is null.
 */
export function ProgressRing({
  percent,
  valueLabel,
  caption,
  subCaption,
  size = 136,
  strokeWidth = 11,
}: ProgressRingProps) {
  const clamped = percent !== null && Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = percent !== null ? circumference * (1 - clamped / 100) : circumference;
  const center = size / 2;

  return (
    <div className="flex flex-col items-center justify-center shrink-0">
      <div
        className="relative flex items-center justify-center"
        style={{ width: size, height: size }}
        role="img"
        aria-label={
          percent !== null ? `${caption}: ${valueLabel}` : `${caption}: Not yet measured`
        }
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          aria-hidden="true"
        >
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke="var(--fc-surface-tint)"
            strokeWidth={strokeWidth}
          />
          {percent !== null && clamped > 0 ? (
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke="var(--fc-gold)"
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{
                transition: 'stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            />
          ) : null}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
          <span className="font-display text-2xl sm:text-[26px] font-semibold text-[var(--fc-ink)] tabular-nums leading-none">
            {valueLabel}
          </span>
          <span className="text-[11px] font-medium text-[var(--fc-ink-muted)] mt-1.5 leading-tight">
            {caption}
          </span>
        </div>
      </div>
      {subCaption ? (
        <p className="text-[11px] text-[var(--fc-ink-muted)] mt-2 text-center max-w-[160px] leading-snug">
          {subCaption}
        </p>
      ) : null}
    </div>
  );
}

export interface AssessmentTrendPoint {
  id: string;
  dateLabel: string;
  takenAt: string;
  scorePct: number;
  title: string;
  courseCode: string;
  typeLabel: string;
}

interface AssessmentTrendChartProps {
  points: AssessmentTrendPoint[];
  onLogAssessment?: () => void;
}

/**
 * Responsive SVG line chart of the student's actual chronological assessments.
 * Deliberately omits any fabricated peer/class average line.
 */
export function AssessmentTrendChart({ points, onLogAssessment }: AssessmentTrendChartProps) {
  const [activeId, setActiveId] = useState<string | null>(null);

  const sorted = useMemo(
    () =>
      [...points]
        .filter((p) => Number.isFinite(p.scorePct))
        .sort((a, b) => a.takenAt.localeCompare(b.takenAt)),
    [points],
  );

  if (sorted.length < 2) {
    return (
      <div className="h-[220px] flex flex-col items-center justify-center text-center px-4 rounded-lg bg-[var(--fc-surface-muted)]">
        <TrendingUp className="w-6 h-6 text-[var(--fc-ink-muted)] mb-2" aria-hidden="true" />
        <p className="text-sm font-medium text-[var(--fc-ink)]">
          {sorted.length === 1
            ? 'One assessment logged so far'
            : 'No assessment trajectory yet'}
        </p>
        <p className="text-xs text-[var(--fc-ink-muted)] mt-1 max-w-xs leading-relaxed">
          {sorted.length === 1
            ? `Latest: ${sorted[0].courseCode} (${sorted[0].scorePct}%). Add one more test or exam score to plot your trend.`
            : 'Record at least two test or exam scores to plot your real performance over time.'}
        </p>
        {onLogAssessment ? (
          <button
            type="button"
            onClick={onLogAssessment}
            className="mt-3 px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
          >
            Log an assessment
          </button>
        ) : null}
      </div>
    );
  }

  const width = 560;
  const height = 220;
  const padLeft = 40;
  const padRight = 20;
  const padTop = 18;
  const padBottom = 34;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const coords = sorted.map((p, idx) => {
    const x =
      sorted.length === 1
        ? padLeft + innerW / 2
        : padLeft + (idx / (sorted.length - 1)) * innerW;
    const clampedScore = Math.max(0, Math.min(100, p.scorePct));
    const y = padTop + innerH - (clampedScore / 100) * innerH;
    return { ...p, x, y, clampedScore };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`;

  const yTicks = [0, 25, 50, 75, 100];
  const labelStride = Math.max(1, Math.ceil(coords.length / 6));
  const activePoint = coords.find((c) => c.id === activeId) ?? coords[coords.length - 1];

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs min-h-[20px]">
        <p className="text-[var(--fc-ink-secondary)]">
          <span className="font-semibold text-[var(--fc-ink)]">{activePoint.courseCode}</span>
          {' · '}
          <span>{activePoint.title}</span>
          {' · '}
          <span className="tabular-nums font-semibold text-[var(--fc-accent-text)]">
            {activePoint.scorePct}%
          </span>
        </p>
        <p className="text-[11px] font-mono text-[var(--fc-ink-muted)] tabular-nums">
          {activePoint.dateLabel} · {activePoint.typeLabel}
        </p>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[210px] overflow-visible"
        role="img"
        aria-label={`Assessment score trend chart across ${sorted.length} logged assessments`}
      >
        <defs>
          <linearGradient id="fcTrendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--fc-academic-blue)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--fc-academic-blue)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => {
          const y = padTop + innerH - (tick / 100) * innerH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="var(--fc-border)"
                strokeWidth="1"
                strokeDasharray={tick === 0 ? undefined : '3 4'}
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="var(--fc-ink-muted)"
                fontFamily="var(--font-mono)"
              >
                {tick}%
              </text>
            </g>
          );
        })}

        <path d={areaPath} fill="url(#fcTrendFill)" />
        <path
          d={linePath}
          fill="none"
          stroke="var(--fc-accent-text)"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {coords.map((c, idx) => {
          const isSelected = c.id === activePoint.id;
          const showLabel = idx % labelStride === 0 || idx === coords.length - 1;
          return (
            <g
              key={c.id}
              onMouseEnter={() => setActiveId(c.id)}
              onClick={() => setActiveId(c.id)}
              onFocus={() => setActiveId(c.id)}
              tabIndex={0}
              role="button"
              aria-label={`${c.courseCode} ${c.title}: ${c.scorePct}% on ${c.dateLabel}`}
              className="cursor-pointer outline-none"
            >
              <circle cx={c.x} cy={c.y} r="12" fill="transparent" />
              <circle
                cx={c.x}
                cy={c.y}
                r={isSelected ? 5.5 : 4}
                fill={isSelected ? 'var(--fc-gold)' : 'var(--fc-surface)'}
                stroke="var(--fc-accent-text)"
                strokeWidth="2.2"
              />
              {showLabel ? (
                <text
                  x={c.x}
                  y={height - 10}
                  textAnchor={
                    idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle'
                  }
                  fontSize="10"
                  fill="var(--fc-ink-muted)"
                  fontFamily="var(--font-mono)"
                >
                  {c.dateLabel}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

interface CourseBarRowProps {
  code: string;
  title: string;
  scorePct: number | null;
  metaLabel: string;
  priorityBand: string;
}

function resolveBarColor(scorePct: number | null, priorityBand: string): string {
  if (scorePct === null) return 'var(--fc-border-strong)';
  if (priorityBand === 'URGENT' || scorePct < 50) return 'var(--fc-burgundy)';
  if (priorityBand === 'ACTIONABLE' || scorePct < 70) return 'var(--fc-gold)';
  return 'var(--fc-forest)';
}

export function CourseBarRow({
  code,
  title,
  scorePct,
  metaLabel,
  priorityBand,
}: CourseBarRowProps) {
  const widthPct = scorePct !== null ? Math.max(2, Math.min(100, scorePct)) : 0;
  const barColor = resolveBarColor(scorePct, priorityBand);

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[var(--fc-ink)] truncate">
            {code} <span className="font-normal text-[var(--fc-ink-secondary)]">· {title}</span>
          </p>
          <p className="text-[11px] text-[var(--fc-ink-muted)] truncate">{metaLabel}</p>
        </div>
        <span className="text-xs font-mono font-semibold text-[var(--fc-ink)] tabular-nums shrink-0">
          {scorePct !== null ? `${scorePct}%` : 'Not measured'}
        </span>
      </div>
      <div
        className="h-2 w-full rounded-full overflow-hidden"
        style={{ backgroundColor: 'var(--fc-surface-tint)' }}
        role="progressbar"
        aria-label={`${code} score`}
        aria-valuenow={scorePct !== null ? Math.round(scorePct) : undefined}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        {scorePct !== null ? (
          <div
            className="h-full rounded-full"
            style={{
              width: `${widthPct}%`,
              backgroundColor: barColor,
              transition: 'width 400ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

export function CoursePerformanceEmpty({ onAddCourse }: { onAddCourse?: () => void }) {
  return (
    <div className="h-[220px] flex flex-col items-center justify-center text-center px-4 rounded-lg bg-[var(--fc-surface-muted)]">
      <BarChart3 className="w-6 h-6 text-[var(--fc-ink-muted)] mb-2" aria-hidden="true" />
      <p className="text-sm font-medium text-[var(--fc-ink)]">No courses added yet</p>
      <p className="text-xs text-[var(--fc-ink-muted)] mt-1 max-w-xs leading-relaxed">
        Add your active semester courses to compare self-reported scores, trends, and priorities side by side.
      </p>
      {onAddCourse ? (
        <button
          type="button"
          onClick={onAddCourse}
          className="mt-3 px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-opacity hover:opacity-90"
          style={{ backgroundColor: 'var(--fc-accent)', color: 'var(--fc-accent-ink)' }}
        >
          Add courses
        </button>
      ) : null}
    </div>
  );
}
