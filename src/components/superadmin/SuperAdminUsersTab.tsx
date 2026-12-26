import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, UserCheck, UserX, X } from 'lucide-react';
import { useCursorPagination } from '../../hooks/useCursorPagination.ts';
import {
  listAuditLogsFilteredPaginated,
  listUsersPaginated,
  updateUserAccountStatus,
  updateUserPrimaryRole,
} from '../../services/superAdminService.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  ROLE_LABELS,
  Role,
  type AuditLog,
  type UserProfile,
} from '../../types/domain.ts';
import { PaginationControls } from '../common/PaginationControls.tsx';
import { SensitiveActionModal } from '../common/SensitiveActionModal.tsx';

interface SuperAdminUsersTabProps {
  actor: UserProfile;
}

const NON_SUPER_ROLES: Role[] = [
  Role.STUDENT,
  Role.ACADEMIC_COACH,
  Role.ACADEMIC_FACILITATOR,
  Role.TUTOR,
  Role.ASSESSOR,
  Role.STUDY_POD_LEADER,
];

function statusStyle(status: UserProfile['status']): string {
  if (status === 'suspended') return 'bg-[var(--fc-danger-bg)] text-[var(--fc-danger-ink)] border-[var(--fc-danger-border)]';
  if (status === 'inactive') return 'bg-[var(--fc-canvas)] text-[var(--fc-ink-secondary)] border-[var(--fc-border)]';
  return 'bg-[var(--fc-forest-bg)] text-[var(--fc-forest-ink)] border-[var(--fc-forest-border)]';
}

export function SuperAdminUsersTab({ actor }: SuperAdminUsersTabProps) {
  const [roleFilter, setRoleFilter] = useState<Role | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<UserProfile['status'] | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);
  const [userAudits, setUserAudits] = useState<AuditLog[]>([]);
  const [loadingAudits, setLoadingAudits] = useState(false);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pendingAction, setPendingAction] = useState<
    | { kind: 'status'; target: UserProfile; nextStatus: UserProfile['status'] }
    | { kind: 'role'; target: UserProfile; nextRole: Role }
    | null
  >(null);

  const pagination = useCursorPagination<UserProfile>({
    initialPageSize: 10,
    initialSortDirection: 'desc',
    fetcher: ({ page, pageSize, sortDirection, afterCursor }) =>
      listUsersPaginated({
        page,
        pageSize,
        roleFilter,
        statusFilter,
        orderDirection: sortDirection,
        afterCursor,
      }),
  });

  useEffect(() => {
    void pagination.loadPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roleFilter, statusFilter]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return pagination.items;
    return pagination.items.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q),
    );
  }, [pagination.items, searchQuery]);

  const openUserDetail = async (user: UserProfile) => {
    setSelectedUser(user);
    setLoadingAudits(true);
    try {
      const res = await listAuditLogsFilteredPaginated({
        page: 1,
        pageSize: 10,
        targetUid: user.uid,
      });
      setUserAudits(res.items);
    } catch {
      setUserAudits([]);
    } finally {
      setLoadingAudits(false);
    }
  };

  const handleConfirmPending = async (reason: string) => {
    if (!pendingAction) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    if (pendingAction.kind === 'status') {
      await updateUserAccountStatus({
        actor,
        target: pendingAction.target,
        nextStatus: pendingAction.nextStatus,
        reason,
      });
      setNoticeMsg(
        `Account status for ${pendingAction.target.email} updated to ${pendingAction.nextStatus}.`,
      );
      if (selectedUser?.uid === pendingAction.target.uid) {
        setSelectedUser({ ...selectedUser, status: pendingAction.nextStatus });
      }
    } else {
      await updateUserPrimaryRole({
        actor,
        target: pendingAction.target,
        nextRole: pendingAction.nextRole,
        reason,
      });
      setNoticeMsg(
        `Primary role for ${pendingAction.target.email} updated to ${ROLE_LABELS[pendingAction.nextRole]}.`,
      );
      if (selectedUser?.uid === pendingAction.target.uid) {
        setSelectedUser({ ...selectedUser, primaryRole: pendingAction.nextRole });
      }
    }
    setPendingAction(null);
    pagination.refresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--fc-border)] pb-4">
        <div>
          <p className="text-xs font-medium text-[var(--fc-ink-muted)]">Section B · User Management</p>
          <h1 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-0.5">
            All Platform Accounts
          </h1>
          <p className="text-xs text-[var(--fc-ink-secondary)] mt-1">
            Search, filter, inspect activity, and activate or suspend accounts with audited re-authentication.
          </p>
        </div>
        <button
          type="button"
          onClick={() => pagination.refresh()}
          disabled={pagination.loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${pagination.loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {errorMsg || pagination.error ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg || pagination.error}
        </div>
      ) : null}
      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-xs text-[var(--fc-forest-ink)]">
          {noticeMsg}
        </div>
      ) : null}

      <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
        <PaginationControls
          meta={pagination.meta}
          loading={pagination.loading}
          onPageChange={pagination.changePage}
          onPageSizeChange={pagination.changePageSize}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="Filter loaded page by name, email, or UID..."
          sortDirection={roleFilter === 'all' && statusFilter === 'all' ? pagination.sortDirection : undefined}
          onSortDirectionChange={roleFilter === 'all' && statusFilter === 'all' ? pagination.changeSortDirection : undefined}
          filterSlot={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by role"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as Role | 'all')}
                className="px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
              >
                <option value="all">All roles</option>
                {Object.values(Role).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by account status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as UserProfile['status'] | 'all')}
                className="px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          }
        />

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--fc-border)] text-[11px] uppercase tracking-wider text-[var(--fc-ink-muted)]">
                <th className="py-2.5 pr-4">Account</th>
                <th className="py-2.5 pr-4">Role</th>
                <th className="py-2.5 pr-4">Status</th>
                <th className="py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--fc-border)] text-xs">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-[var(--fc-ink-muted)]">
                    {pagination.loading ? 'Loading accounts...' : 'No accounts match the current filters.'}
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isProtected =
                    u.uid === actor.uid ||
                    u.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
                  return (
                    <tr key={u.uid} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-[var(--fc-ink)]">{u.displayName}</p>
                        <p className="text-[11px] text-[var(--fc-ink-muted)]">{u.email}</p>
                      </td>
                      <td className="py-3 pr-4 text-[var(--fc-ink-secondary)]">
                        {ROLE_LABELS[u.primaryRole] ?? u.primaryRole}
                      </td>
                      <td className="py-3 pr-4">
                        <span className={`inline-block px-2 py-0.5 text-[11px] font-medium border rounded ${statusStyle(u.status)}`}>
                          {u.status}
                        </span>
                      </td>
                      <td className="py-3 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => void openUserDetail(u)}
                          className="px-2.5 py-1 text-[11px] font-medium border border-[var(--fc-border-strong)] rounded-md text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                        >
                          Details
                        </button>
                        {!isProtected ? (
                          u.status === 'suspended' ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingAction({ kind: 'status', target: u, nextStatus: 'active' })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-[var(--fc-forest-ink)] rounded-md hover:bg-[#DCFCE7] cursor-pointer"
                            >
                              <UserCheck className="w-3 h-3" aria-hidden="true" />
                              Activate
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingAction({ kind: 'status', target: u, nextStatus: 'suspended' })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-[var(--fc-danger-ink)] rounded-md hover:bg-[#FEE2E2] cursor-pointer"
                            >
                              <UserX className="w-3 h-3" aria-hidden="true" />
                              Suspend
                            </button>
                          )
                        ) : (
                          <span className="text-[11px] text-[var(--fc-ink-muted)]">Protected</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedUser ? (
        <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--fc-border)] pb-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--fc-ink)]">{selectedUser.displayName}</h2>
              <p className="text-xs text-[var(--fc-ink-muted)]">
                {selectedUser.email} · UID: <span className="font-mono">{selectedUser.uid}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedUser(null)}
              aria-label="Close account details"
              className="text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {selectedUser.uid !== actor.uid &&
          selectedUser.email.toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase() &&
          NON_SUPER_ROLES.includes(selectedUser.primaryRole) ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="text-xs text-[var(--fc-ink-secondary)]">Update operational role:</label>
              <select
                value={selectedUser.primaryRole}
                onChange={(e) =>
                  setPendingAction({
                    kind: 'role',
                    target: selectedUser,
                    nextRole: e.target.value as Role,
                  })
                }
                className="px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)] text-[var(--fc-ink)]"
              >
                {NON_SUPER_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              <span className="text-[11px] text-[var(--fc-ink-muted)]">
                To grant Administrator privileges, use the Administrator Management section.
              </span>
            </div>
          ) : null}

          <div>
            <h3 className="text-xs font-semibold text-[var(--fc-ink)] mb-2">Recent account audit trail</h3>
            {loadingAudits ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">Loading activity...</p>
            ) : userAudits.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No targeted audit entries recorded for this account.</p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {userAudits.map((log) => (
                  <div key={log.id} className="py-2 text-xs">
                    <p className="text-[var(--fc-ink)]">{log.summary}</p>
                    <p className="text-[11px] text-[var(--fc-ink-muted)]">
                      By {log.actorEmail} · {log.reason ? `Reason: ${log.reason}` : log.action}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      <SensitiveActionModal
        open={Boolean(pendingAction)}
        title={
          pendingAction?.kind === 'status'
            ? `${pendingAction.nextStatus === 'suspended' ? 'Suspend' : 'Activate'} account`
            : 'Change primary role'
        }
        description={
          pendingAction?.kind === 'status'
            ? `This will set ${pendingAction.target.email} to "${pendingAction.nextStatus}". Suspended users are blocked immediately at sign-in and by Firestore rules.`
            : pendingAction
              ? `Change ${pendingAction.target.email} to ${ROLE_LABELS[pendingAction.nextRole]}.`
              : ''
        }
        confirmLabel={
          pendingAction?.kind === 'status' && pendingAction.nextStatus === 'suspended'
            ? 'Confirm suspension'
            : 'Confirm change'
        }
        tone={
          pendingAction?.kind === 'status' && pendingAction.nextStatus === 'suspended'
            ? 'danger'
            : 'primary'
        }
        onCancel={() => setPendingAction(null)}
        onConfirm={handleConfirmPending}
      />
    </div>
  );
}
