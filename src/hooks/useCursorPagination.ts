import { useCallback, useRef, useState } from 'react';
import { computePaginationMeta, DEFAULT_PAGE_SIZE } from '../domain/phaseDEngine.ts';
import { isTransientFirebaseNetworkError } from '../lib/firebaseRetry.ts';
import type { PaginatedResult, PaginationMeta, SortDirection } from '../types/domain.ts';

interface UseCursorPaginationOptions<T> {
  initialPageSize?: number;
  initialSortDirection?: SortDirection;
  fetcher: (params: {
    page: number;
    pageSize: number;
    sortDirection: SortDirection;
    afterCursor: unknown | null;
  }) => Promise<PaginatedResult<T>>;
}

/**
 * Manages server-side Firestore cursor pagination without loading full datasets.
 * Caches the tail snapshot cursor for each visited page so Prev/Next stay deterministic.
 */
export function useCursorPagination<T>({
  initialPageSize = DEFAULT_PAGE_SIZE,
  initialSortDirection = 'desc',
  fetcher,
}: UseCursorPaginationOptions<T>) {
  const [items, setItems] = useState<T[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>(() =>
    computePaginationMeta({ totalRecords: 0, page: 1, pageSize: initialPageSize }),
  );
  const [sortDirection, setSortDirectionState] = useState<SortDirection>(initialSortDirection);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Maps page number N -> tail document cursor of page N
  const cursorMapRef = useRef<Map<number, unknown | null>>(new Map());
  const requestIdRef = useRef(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const loadPage = useCallback(
    async (
      targetPage: number,
      overridePageSize?: number,
      overrideSortDir?: SortDirection,
    ) => {
      const requestId = ++requestIdRef.current;
      const safePageSize = overridePageSize ?? meta.pageSize;
      const safeSort = overrideSortDir ?? sortDirection;
      const isReset =
        (overridePageSize !== undefined && overridePageSize !== meta.pageSize) ||
        (overrideSortDir !== undefined && overrideSortDir !== sortDirection) ||
        targetPage === 1;

      if (isReset) {
        cursorMapRef.current.clear();
      }

      const resolvedPage = isReset ? 1 : Math.max(1, targetPage);
      const afterCursor =
        resolvedPage > 1 ? (cursorMapRef.current.get(resolvedPage - 1) ?? null) : null;

      // If jumping forward without a cached predecessor cursor, restart at page 1 cleanly
      const effectivePage = resolvedPage > 1 && !afterCursor ? 1 : resolvedPage;

      setLoading(true);
      setError(null);
      try {
        const res = await fetcherRef.current({
          page: effectivePage,
          pageSize: safePageSize,
          sortDirection: safeSort,
          afterCursor: effectivePage > 1 ? afterCursor : null,
        });
        if (requestId !== requestIdRef.current) return;
        cursorMapRef.current.set(res.meta.page, res.lastCursor);
        setItems(res.items);
        setMeta(res.meta);
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        console.error('Paginated fetch failed:', err);
        if (isTransientFirebaseNetworkError(err)) {
          setError('Network connection interrupted while loading records. Please check your connection and try again.');
        } else {
          setError('Unable to load records right now.');
        }
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
        }
      }
    },
    [meta.pageSize, sortDirection],
  );

  const changePage = useCallback(
    (nextPage: number) => {
      void loadPage(nextPage);
    },
    [loadPage],
  );

  const changePageSize = useCallback(
    (nextSize: number) => {
      void loadPage(1, nextSize, sortDirection);
    },
    [loadPage, sortDirection],
  );

  const changeSortDirection = useCallback(
    (nextDir: SortDirection) => {
      setSortDirectionState(nextDir);
      void loadPage(1, meta.pageSize, nextDir);
    },
    [loadPage, meta.pageSize],
  );

  const refresh = useCallback(() => {
    cursorMapRef.current.clear();
    void loadPage(1);
  }, [loadPage]);

  return {
    items,
    meta,
    sortDirection,
    loading,
    error,
    loadPage,
    changePage,
    changePageSize,
    changeSortDirection,
    refresh,
  };
}
