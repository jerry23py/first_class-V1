import {
  collection,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type WhereFilterOp,
} from 'firebase/firestore';
import { computePaginationMeta, sanitizePageSize } from '../domain/phaseDEngine.ts';
import { db, handleFirestoreError } from '../lib/firebase.ts';
import { withTransientRetry } from '../lib/firebaseRetry.ts';
import { OperationType, type PaginatedResult, type SortDirection } from '../types/domain.ts';

export interface FirestoreFilterSpec {
  field: string;
  op: WhereFilterOp;
  value: string | number | boolean;
}

export interface ServerPaginateOptions<T> {
  collectionPath: string;
  page: number;
  pageSize: number;
  orderByField?: string;
  orderDirection?: SortDirection;
  /** Single equality filter safely matched with built-in Firestore indexes. */
  filters?: FirestoreFilterSpec[];
  /** Cursor document snapshot from the end of page (page - 1). */
  afterCursor?: unknown | null;
  mapDoc: (id: string, data: Record<string, unknown>) => T;
}

/**
 * Reliable server-side Firestore pagination using getCountFromServer + limit + startAfter.
 * Never loads entire datasets into the browser.
 * Retries transient auth-token / network interruptions (max 2 attempts with backoff)
 * without retrying permission, index, or quota errors.
 *
 * Index note: when equality `filters` are applied alongside sorting on a different field,
 * Firestore may require a composite index; callers should either omit orderByField when
 * filtering on another field or supply an indexed field.
 */
export async function fetchPaginatedCollection<T>(
  options: ServerPaginateOptions<T>,
): Promise<PaginatedResult<T>> {
  const pageSize = sanitizePageSize(options.pageSize);
  const requestedPage = Math.max(1, Math.floor(options.page));
  const colRef = collection(db, options.collectionPath);

  const filterConstraints: QueryConstraint[] = (options.filters ?? []).map((f) =>
    where(f.field, f.op, f.value),
  );

  try {
    const countQuery =
      filterConstraints.length > 0 ? query(colRef, ...filterConstraints) : query(colRef);
    const countSnap = await withTransientRetry(() => getCountFromServer(countQuery), {
      maxRetries: 2,
      baseDelayMs: 450,
    });
    const totalRecords = countSnap.data().count;

    const meta = computePaginationMeta({
      totalRecords,
      page: requestedPage,
      pageSize,
    });

    if (totalRecords === 0) {
      return { items: [], meta, lastCursor: null };
    }

    const pageConstraints: QueryConstraint[] = [...filterConstraints];
    if (options.orderByField) {
      pageConstraints.push(orderBy(options.orderByField, options.orderDirection ?? 'desc'));
    }
    if (meta.page > 1 && options.afterCursor) {
      pageConstraints.push(startAfter(options.afterCursor as QueryDocumentSnapshot));
    }
    pageConstraints.push(limit(pageSize));

    const snap = await withTransientRetry(() => getDocs(query(colRef, ...pageConstraints)), {
      maxRetries: 2,
      baseDelayMs: 450,
    });
    const items = snap.docs.map((d) =>
      options.mapDoc(d.id, d.data() as Record<string, unknown>),
    );
    const lastCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;

    return { items, meta, lastCursor };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, options.collectionPath);
  }
}
