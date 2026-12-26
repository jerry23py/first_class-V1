import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  ADMIN_PERMISSION_CATALOG,
  resolveEffectivePermissions,
} from '../../domain/superAdminEngine.ts';
import {
  createAdminInvite,
  grantOrUpdateAdminRecord,
  initializeDefaultPermissionGroups,
  listAdminInvites,
  listAdminRecords,
  listPermissionGroups,
  listUsersPaginated,
  revokeAdminInvite,
  savePermissionGroup,
} from '../../services/superAdminService.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  ROLE_LABELS,
  Role,
  type AdminAccountStatus,
  type AdminInvite,
  type AdminPermission,
  type AdminRecord,
  type PermissionGroup,
  type UserProfile,
} from '../../types/domain.ts';
import { SensitiveActionModal } from '../common/SensitiveActionModal.tsx';

interface SuperAdminAdminsTabProps {
  actor: UserProfile;
  mode: 'admins' | 'permissions';
}

export function SuperAdminAdminsTab({ actor, mode }: SuperAdminAdminsTabProps) {
  const [admins, setAdmins] = useState<AdminRecord[]>([]);
  const [invites, setInvites] = useState<AdminInvite[]>([]);
  const [groups, setGroups] = useState<PermissionGroup[]>([]);
  const [candidateUsers, setCandidateUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Promote existing verified user form
  const [grantUid, setGrantUid] = useState('');
  const [grantRole, setGrantRole] = useState<
    typeof Role.SUPER_ADMIN | typeof Role.PROGRAMME_ADMIN | typeof Role.CONTENT_EDITOR
  >(Role.PROGRAMME_ADMIN);
  const [grantStatus, setGrantStatus] = useState<AdminAccountStatus>('active');
  const [grantGroupIds, setGrantGroupIds] = useState<string[]>([]);
  const [grantPerms, setGrantPerms] = useState<AdminPermission[]>([]);
  const [grantNotes, setGrantNotes] = useState('');

  // Passwordless invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<
    typeof Role.PROGRAMME_ADMIN | typeof Role.CONTENT_EDITOR
  >(Role.PROGRAMME_ADMIN);
  const [inviteGroupIds, setInviteGroupIds] = useState<string[]>([]);
  const [invitePerms, setInvitePerms] = useState<AdminPermission[]>([]);
  const [inviteNotes, setInviteNotes] = useState('');

  // Permission group form
  const [editingGroupId, setEditingGroupId] = useState<string | undefined>(undefined);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupPerms, setGroupPerms] = useState<AdminPermission[]>([]);

  // Sensitive modal pending operation
  const [pendingAction, setPendingAction] = useState<
    | { kind: 'grant' }
    | { kind: 'invite' }
    | { kind: 'revoke_invite'; invite: AdminInvite }
    | { kind: 'status'; record: AdminRecord; nextStatus: AdminAccountStatus }
    | { kind: 'group' }
    | null
  >(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [admList, invList, grpList, usrPage] = await Promise.all([
        listAdminRecords(),
        listAdminInvites(),
        listPermissionGroups(),
        listUsersPaginated({ page: 1, pageSize: 50 }),
      ]);
      setAdmins(admList);
      setInvites(invList);
      setGroups(grpList);
      setCandidateUsers(usrPage.items);
    } catch (err) {
      console.error('Failed to load admin management data:', err);
      setErrorMsg('Unable to load administrator and permission records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const effectiveGrantPerms = useMemo(
    () => resolveEffectivePermissions(grantGroupIds, grantPerms, groups),
    [grantGroupIds, grantPerms, groups],
  );

  const effectiveInvitePerms = useMemo(
    () => resolveEffectivePermissions(inviteGroupIds, invitePerms, groups),
    [inviteGroupIds, invitePerms, groups],
  );

  const toggleItem = <T extends string>(list: T[], val: T): T[] =>
    list.includes(val) ? list.filter((x) => x !== val) : [...list, val];

  const handleInitDefaults = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await initializeDefaultPermissionGroups(actor);
      setNoticeMsg('Default permission groups initialized.');
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not initialize permission groups.');
    }
  };

  const handleConfirmPending = async (reason: string) => {
    if (!pendingAction) return;
    setErrorMsg(null);
    setNoticeMsg(null);

    if (pendingAction.kind === 'grant') {
      const target = candidateUsers.find((u) => u.uid === grantUid);
      if (!target) throw new Error('Select a verified user account to promote or update.');
      await grantOrUpdateAdminRecord({
        actor,
        actorIsSuperAdmin: true,
        uid: target.uid,
        email: target.email,
        role: grantRole,
        status: grantStatus,
        permissionGroupIds: grantGroupIds,
        permissions: grantRole === Role.SUPER_ADMIN ? [] : effectiveGrantPerms,
        notes: grantNotes,
        reason,
      });
      setNoticeMsg(`Updated administrator access for ${target.email}.`);
      setGrantUid('');
      setGrantNotes('');
      setGrantGroupIds([]);
      setGrantPerms([]);
    } else if (pendingAction.kind === 'invite') {
      await createAdminInvite({
        actor,
        email: inviteEmail,
        role: inviteRole,
        permissionGroupIds: inviteGroupIds,
        permissions: effectiveInvitePerms,
        notes: inviteNotes,
        reason,
      });
      setNoticeMsg(`Created passwordless administrator invite for ${inviteEmail.trim().toLowerCase()}.`);
      setInviteEmail('');
      setInviteNotes('');
      setInviteGroupIds([]);
      setInvitePerms([]);
    } else if (pendingAction.kind === 'revoke_invite') {
      await revokeAdminInvite({
        actor,
        inviteId: pendingAction.invite.id,
        email: pendingAction.invite.email,
        reason,
      });
      setNoticeMsg(`Revoked pending invite for ${pendingAction.invite.email}.`);
    } else if (pendingAction.kind === 'status') {
      await grantOrUpdateAdminRecord({
        actor,
        actorIsSuperAdmin: true,
        uid: pendingAction.record.uid,
        email: pendingAction.record.email,
        role: pendingAction.record.role,
        status: pendingAction.nextStatus,
        permissionGroupIds: pendingAction.record.permissionGroupIds ?? [],
        permissions: pendingAction.record.permissions ?? [],
        notes: pendingAction.record.notes,
        reason,
      });
      setNoticeMsg(`Set ${pendingAction.record.email} to ${pendingAction.nextStatus}.`);
    } else if (pendingAction.kind === 'group') {
      await savePermissionGroup({
        actor,
        groupId: editingGroupId,
        name: groupName,
        description: groupDesc,
        permissions: groupPerms,
        reason,
      });
      setNoticeMsg(`Saved permission group "${groupName.trim()}".`);
      setEditingGroupId(undefined);
      setGroupName('');
      setGroupDesc('');
      setGroupPerms([]);
    }

    setPendingAction(null);
    await load();
  };

  const prefillEditAdmin = (rec: AdminRecord) => {
    setGrantUid(rec.uid);
    setGrantRole(rec.role);
    setGrantStatus(rec.status ?? 'active');
    setGrantGroupIds(rec.permissionGroupIds ?? []);
    setGrantPerms(rec.permissions ?? []);
    setGrantNotes(rec.notes ?? '');
  };

  const prefillEditGroup = (grp: PermissionGroup) => {
    setEditingGroupId(grp.id);
    setGroupName(grp.name);
    setGroupDesc(grp.description);
    setGroupPerms(grp.permissions);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--fc-border)] pb-4">
        <div>
          <p className="text-xs font-medium text-[var(--fc-ink-muted)]">
            {mode === 'admins'
              ? 'Section C · Administrator Management'
              : 'Section D · Role & Permission Management'}
          </p>
          <h1 className="font-display text-2xl font-semibold text-[var(--fc-ink)] mt-0.5">
            {mode === 'admins' ? 'Administrators & Onboarding Invites' : 'Permission Groups & Capability Matrix'}
          </h1>
          <p className="text-xs text-[var(--fc-ink-secondary)] mt-1">
            {mode === 'admins'
              ? 'Promote verified users or issue passwordless invites. All changes require re-authentication and protect the last active Super Admin.'
              : 'Define reusable least-privilege permission groups enforced by Firestore security rules and AdminStudio navigation.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {mode === 'permissions' && groups.length === 0 ? (
            <button
              type="button"
              onClick={() => void handleInitDefaults()}
              className="px-3.5 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] cursor-pointer"
            >
              Initialize default groups
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-[var(--fc-border-strong)] bg-[var(--fc-surface)] text-[var(--fc-ink)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {errorMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}
      {noticeMsg ? (
        <div className="p-3.5 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-xs text-[var(--fc-forest-ink)]">
          {noticeMsg}
        </div>
      ) : null}

      {mode === 'admins' ? (
        <>
          {/* Current Administrators Table */}
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--fc-ink)]">Assigned Administrators</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--fc-border)] text-[11px] uppercase tracking-wider text-[var(--fc-ink-muted)]">
                    <th className="py-2 pr-4">Administrator</th>
                    <th className="py-2 pr-4">Role</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Permissions</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--fc-border)] text-xs">
                  <tr className="bg-[#F8FAFC]">
                    <td className="py-3 pr-4">
                      <p className="font-medium text-[var(--fc-ink)]">{BOOTSTRAPPED_ADMIN_EMAIL}</p>
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">Bootstrapped platform owner</p>
                    </td>
                    <td className="py-3 pr-4 font-medium text-[var(--fc-accent-text)]">Super Administrator</td>
                    <td className="py-3 pr-4 text-[var(--fc-forest-ink)]">active</td>
                    <td className="py-3 pr-4 text-[var(--fc-ink-secondary)]">Full governance access</td>
                    <td className="py-3 text-right text-[11px] text-[var(--fc-ink-muted)]">Protected</td>
                  </tr>
                  {admins.map((rec) => {
                    const isSelf = rec.uid === actor.uid;
                    const isBoot = rec.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
                    const status = rec.status ?? 'active';
                    return (
                      <tr key={rec.uid}>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-[var(--fc-ink)]">{rec.email}</p>
                          <p className="text-[11px] text-[var(--fc-ink-muted)] font-mono">{rec.uid}</p>
                        </td>
                        <td className="py-3 pr-4 text-[var(--fc-ink-secondary)]">{ROLE_LABELS[rec.role]}</td>
                        <td className="py-3 pr-4">
                          <span className="text-[11px] font-medium">{status}</span>
                        </td>
                        <td className="py-3 pr-4 text-[11px] text-[var(--fc-ink-secondary)]">
                          {rec.role === Role.SUPER_ADMIN
                            ? 'Full governance access'
                            : (rec.permissions ?? []).length > 0
                              ? (rec.permissions ?? []).join(', ')
                              : 'None assigned'}
                        </td>
                        <td className="py-3 text-right whitespace-nowrap space-x-2">
                          {!isSelf && !isBoot ? (
                            <>
                              <button
                                type="button"
                                onClick={() => prefillEditAdmin(rec)}
                                className="px-2.5 py-1 text-[11px] border border-[var(--fc-border-strong)] rounded-md text-[var(--fc-ink)] hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                              >
                                Edit
                              </button>
                              {status === 'active' ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingAction({ kind: 'status', record: rec, nextStatus: 'suspended' })
                                  }
                                  className="px-2.5 py-1 text-[11px] border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-[var(--fc-danger-ink)] rounded-md cursor-pointer"
                                >
                                  Suspend
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingAction({ kind: 'status', record: rec, nextStatus: 'active' })
                                  }
                                  className="px-2.5 py-1 text-[11px] border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-[var(--fc-forest-ink)] rounded-md cursor-pointer"
                                >
                                  Restore
                                </button>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] text-[var(--fc-ink-muted)]">Protected</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid xl:grid-cols-2 gap-6">
            {/* Promote / Update Existing Verified User */}
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
                <ShieldCheck className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                Promote or Update Existing User
              </div>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Verified user account</label>
                  <select
                    value={grantUid}
                    onChange={(e) => setGrantUid(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                  >
                    <option value="">Select user...</option>
                    {candidateUsers
                      .filter(
                        (u) =>
                          u.uid !== actor.uid &&
                          u.email.toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase(),
                      )
                      .map((u) => (
                        <option key={u.uid} value={u.uid}>
                          {u.displayName} ({u.email})
                        </option>
                      ))}
                  </select>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Admin role</label>
                    <select
                      value={grantRole}
                      onChange={(e) =>
                        setGrantRole(
                          e.target.value as
                            | typeof Role.SUPER_ADMIN
                            | typeof Role.PROGRAMME_ADMIN
                            | typeof Role.CONTENT_EDITOR,
                        )
                      }
                      className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      <option value={Role.PROGRAMME_ADMIN}>Administrator (Programme)</option>
                      <option value={Role.CONTENT_EDITOR}>Administrator (Content)</option>
                      <option value={Role.SUPER_ADMIN}>Super Administrator</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--fc-ink-secondary)] mb-1">Status</label>
                    <select
                      value={grantStatus}
                      onChange={(e) => setGrantStatus(e.target.value as AdminAccountStatus)}
                      className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                    >
                      <option value="active">Active</option>
                      <option value="suspended">Suspended</option>
                      <option value="revoked">Revoked</option>
                    </select>
                  </div>
                </div>

                {grantRole !== Role.SUPER_ADMIN ? (
                  <>
                    {groups.length > 0 ? (
                      <div>
                        <p className="text-xs font-medium text-[var(--fc-ink-secondary)] mb-1.5">Permission groups</p>
                        <div className="flex flex-wrap gap-2">
                          {groups.map((g) => (
                            <label key={g.id} className="inline-flex items-center gap-1.5 text-xs border border-[var(--fc-border)] rounded px-2.5 py-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={grantGroupIds.includes(g.id)}
                                onChange={() => setGrantGroupIds((prev) => toggleItem(prev, g.id))}
                              />
                              {g.name}
                            </label>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    <div>
                      <p className="text-xs font-medium text-[var(--fc-ink-secondary)] mb-1.5">
                        Direct capabilities (effective: {effectiveGrantPerms.length})
                      </p>
                      <div className="grid sm:grid-cols-2 gap-1.5">
                        {ADMIN_PERMISSION_CATALOG.map((p) => (
                          <label key={p.id} className="inline-flex items-center gap-1.5 text-[11px] text-[var(--fc-ink)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={effectiveGrantPerms.includes(p.id)}
                              onChange={() => setGrantPerms((prev) => toggleItem(prev, p.id))}
                            />
                            {p.label}
                          </label>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-[11px] text-[var(--fc-ink-secondary)] bg-[var(--fc-canvas)] border border-[var(--fc-border)] rounded-md p-2.5">
                    Super Administrators hold full platform governance. For backend telemetry access, also add their email to <code className="font-mono">SUPER_ADMIN_EMAILS</code> in Settings → Secrets.
                  </p>
                )}

                <input
                  value={grantNotes}
                  onChange={(e) => setGrantNotes(e.target.value)}
                  placeholder="Optional assignment note..."
                  className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
                />
                <button
                  type="button"
                  disabled={!grantUid}
                  onClick={() => setPendingAction({ kind: 'grant' })}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  Save administrator access
                </button>
              </div>
            </div>

            {/* Passwordless Email-Bound Admin Invite */}
            <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
                <Plus className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
                Passwordless Administrator Invite
              </div>
              <p className="text-[11px] text-[var(--fc-ink-muted)]">
                Invites never contain passwords and cannot grant Super Admin. Once the invited person verifies their email, promote their verified account on the left.
              </p>
              <div className="space-y-3">
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="admin@institution.edu"
                  className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
                />
                <select
                  value={inviteRole}
                  onChange={(e) =>
                    setInviteRole(
                      e.target.value as typeof Role.PROGRAMME_ADMIN | typeof Role.CONTENT_EDITOR,
                    )
                  }
                  className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
                >
                  <option value={Role.PROGRAMME_ADMIN}>Administrator (Programme)</option>
                  <option value={Role.CONTENT_EDITOR}>Administrator (Content)</option>
                </select>
                {groups.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {groups.map((g) => (
                      <label key={g.id} className="inline-flex items-center gap-1.5 text-xs border border-[var(--fc-border)] rounded px-2.5 py-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={inviteGroupIds.includes(g.id)}
                          onChange={() => setInviteGroupIds((prev) => toggleItem(prev, g.id))}
                        />
                        {g.name}
                      </label>
                    ))}
                  </div>
                ) : null}
                <div className="grid sm:grid-cols-2 gap-1.5">
                  {ADMIN_PERMISSION_CATALOG.map((p) => (
                    <label key={p.id} className="inline-flex items-center gap-1.5 text-[11px] text-[var(--fc-ink)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={effectiveInvitePerms.includes(p.id)}
                        onChange={() => setInvitePerms((prev) => toggleItem(prev, p.id))}
                      />
                      {p.label}
                    </label>
                  ))}
                </div>
                <input
                  value={inviteNotes}
                  onChange={(e) => setInviteNotes(e.target.value)}
                  placeholder="Optional invite note..."
                  className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
                />
                <button
                  type="button"
                  disabled={!inviteEmail.trim() || effectiveInvitePerms.length === 0}
                  onClick={() => setPendingAction({ kind: 'invite' })}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  Create pending invite
                </button>
              </div>

              {invites.length > 0 ? (
                <div className="pt-3 border-t border-[var(--fc-border)] space-y-2">
                  <p className="text-xs font-medium text-[var(--fc-ink)]">Issued Invites</p>
                  <div className="divide-y divide-[var(--fc-border)]">
                    {invites.map((inv) => (
                      <div key={inv.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <p className="font-medium text-[var(--fc-ink)]">{inv.email}</p>
                          <p className="text-[11px] text-[var(--fc-ink-muted)]">
                            {ROLE_LABELS[inv.role]} · {inv.status}
                          </p>
                        </div>
                        {inv.status === 'pending' ? (
                          <button
                            type="button"
                            onClick={() => setPendingAction({ kind: 'revoke_invite', invite: inv })}
                            className="px-2 py-1 text-[11px] border border-[var(--fc-danger-border)] text-[var(--fc-danger-ink)] rounded cursor-pointer"
                          >
                            Revoke
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <div className="grid xl:grid-cols-2 gap-6 items-start">
          {/* Existing Permission Groups */}
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--fc-ink)]">Defined Permission Groups</h2>
            {groups.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">
                No permission groups created yet. Initialize the default groups or create a custom group.
              </p>
            ) : (
              <div className="divide-y divide-[var(--fc-border)]">
                {groups.map((grp) => (
                  <div key={grp.id} className="py-3 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-[var(--fc-ink)]">{grp.name}</p>
                        <p className="text-[11px] text-[var(--fc-ink-secondary)]">{grp.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => prefillEditGroup(grp)}
                        className="px-2.5 py-1 text-[11px] border border-[var(--fc-border-strong)] rounded-md hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                    <p className="text-[11px] text-[var(--fc-ink-muted)] font-mono">
                      {grp.permissions.join(', ')}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Create / Edit Group */}
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--fc-ink)]">
              {editingGroupId ? 'Edit Permission Group' : 'Create Permission Group'}
            </h2>
            <div className="space-y-3">
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Group name (e.g. Cohort Operations)"
                className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
              />
              <textarea
                rows={2}
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="Concise scope description..."
                className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
              />
              <div className="space-y-2">
                <p className="text-xs font-medium text-[var(--fc-ink-secondary)]">Included capabilities</p>
                {ADMIN_PERMISSION_CATALOG.map((p) => (
                  <label key={p.id} className="flex items-start gap-2 text-xs text-[var(--fc-ink)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={groupPerms.includes(p.id)}
                      onChange={() => setGroupPerms((prev) => toggleItem(prev, p.id))}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="font-medium">{p.label}</strong>
                      <span className="block text-[11px] text-[var(--fc-ink-muted)]">{p.description}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={!groupName.trim() || !groupDesc.trim() || groupPerms.length === 0}
                  onClick={() => setPendingAction({ kind: 'group' })}
                  className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md hover:bg-[var(--fc-accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  {editingGroupId ? 'Save group changes' : 'Create group'}
                </button>
                {editingGroupId ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingGroupId(undefined);
                      setGroupName('');
                      setGroupDesc('');
                      setGroupPerms([]);
                    }}
                    className="px-3 py-2 text-xs text-[var(--fc-ink-secondary)] cursor-pointer"
                  >
                    Cancel edit
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}

      <SensitiveActionModal
        open={Boolean(pendingAction)}
        title={
          pendingAction?.kind === 'grant'
            ? 'Confirm administrator access change'
            : pendingAction?.kind === 'invite'
              ? 'Confirm administrator invite'
              : pendingAction?.kind === 'revoke_invite'
                ? 'Revoke administrator invite'
                : pendingAction?.kind === 'status'
                  ? `Set administrator to ${pendingAction.nextStatus}`
                  : 'Save permission group'
        }
        description="This governance change is recorded in the immutable audit trail and requires identity verification."
        confirmLabel="Confirm & log"
        tone={
          pendingAction?.kind === 'revoke_invite' ||
          (pendingAction?.kind === 'status' && pendingAction.nextStatus !== 'active')
            ? 'danger'
            : 'primary'
        }
        onCancel={() => setPendingAction(null)}
        onConfirm={handleConfirmPending}
      />
    </div>
  );
}
