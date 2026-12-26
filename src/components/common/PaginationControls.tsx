import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { ALLOWED_PAGE_SIZES } from '../../domain/phaseDEngine.ts';
import type { PaginationMeta, SortDirection } from '../../types/domain.ts';

interface PaginationControlsProps {
  meta: PaginationMeta;
  loading?: boolean;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextSize: number) => void;
  searchQuery?: string;
  onSearchChange?: (nextQuery: string) => void;
  searchPlaceholder?: string;
  sortDirection?: SortDirection;
  onSortDirectionChange?: (nextDir: SortDirection) => void;
  sortLabel?: string;
  filterSlot?: React.ReactNode;
}

export function PaginationControls({
  meta,
  loading = false,
  onPageChange,
  onPageSizeChange,
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'Filter current page...',
  sortDirection,
  onSortDirectionChange,
  sortLabel = 'Sort',
  filterSlot,
}: PaginationControlsProps) {
  const showToolbar = Boolean(onSearchChange || onSortDirectionChange || filterSlot);

  return (
    <div className="space-y-3">
      {showToolbar ? (
        <div className="flex flex-wrap items-center gap-2.5">
          {onSearchChange ? (
            <div className="relative flex-1 min-w-[180px]">
              <Search
                className="w-3.5 h-3.5 text-[var(--fc-ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery ?? ''}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 focus:border-[var(--fc-accent)]"
              />
            </div>
          ) : null}

          {filterSlot}

          {onSortDirectionChange && sortDirection ? (
            <select
              aria-label={sortLabel}
              value={sortDirection}
              onChange={(e) => onSortDirectionChange(e.target.value as SortDirection)}
              className="px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
            >
              <option value="desc">Newest first</option>
              <option value="asc">Oldest first</option>
            </select>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--fc-border)] text-xs text-[var(--fc-ink-muted)]">
        <div className="flex flex-wrap items-center gap-3 tabular-nums">
          <span>
            {meta.totalRecords === 0
              ? '0 records'
              : `Showing ${meta.rangeStart}–${meta.rangeEnd} of ${meta.totalRecords}`}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Page <strong className="font-semibold text-[var(--fc-ink)]">{meta.page}</strong> of{' '}
            <strong className="font-semibold text-[var(--fc-ink)]">{meta.totalPages}</strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5">
            <span>Rows</span>
            <select
              value={meta.pageSize}
              disabled={loading}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="px-2 py-1 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] tabular-nums"
            >
              {ALLOWED_PAGE_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            disabled={loading || !meta.hasPrev}
            onClick={() => onPageChange(meta.page - 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-canvas)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Prev
          </button>

          <button
            type="button"
            disabled={loading || !meta.hasNext}
            onClick={() => onPageChange(meta.page + 1)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)] hover:bg-[var(--fc-canvas)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
