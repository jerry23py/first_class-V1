import { useState } from 'react';
import {
  Database,
  Eye,
  KeyRound,
  LayoutDashboard,
  ScrollText,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { UserProfile } from '../../types/domain.ts';
import { AcademicBanner, FC_IMAGERY } from '../common/DesignPrimitives.tsx';
import { SuperAdminAdminsTab } from './SuperAdminAdminsTab.tsx';
import { SuperAdminOverviewTab } from './SuperAdminOverviewTab.tsx';
import { SuperAdminOversightTab } from './SuperAdminOversightTab.tsx';
import { SuperAdminSystemTab } from './SuperAdminSystemTab.tsx';
import { SuperAdminUsersTab } from './SuperAdminUsersTab.tsx';

type SuperAdminSection =
  | 'overview'
  | 'users'
  | 'admins'
  | 'permissions'
  | 'oversight'
  | 'config'
  | 'audit'
  | 'maintenance';

interface SuperAdminConsoleProps {
  actor: UserProfile;
}

const NAV_ITEMS: Array<{
  id: SuperAdminSection;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'overview', label: 'Platform Overview', icon: LayoutDashboard },
  { id: 'users', label: 'User Management', icon: Users },
  { id: 'admins', label: 'Administrators', icon: ShieldCheck },
  { id: 'permissions', label: 'Roles & Permissions', icon: KeyRound },
  { id: 'oversight', label: 'Academic Oversight', icon: Eye },
  { id: 'config', label: 'System Configuration', icon: Settings },
  { id: 'audit', label: 'Security & Audit', icon: ScrollText },
  { id: 'maintenance', label: 'Data & Maintenance', icon: Database },
];

export function SuperAdminConsole({ actor }: SuperAdminConsoleProps) {
  const [section, setSection] = useState<SuperAdminSection>('overview');

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-6 sm:py-8 grid lg:grid-cols-[248px_1fr] gap-6 sm:gap-8">
      {/* Sidebar navigation (desktop vertical, mobile horizontal scroll) */}
      <aside className="lg:sticky lg:top-20 self-start">
        <div className="fc-card p-3 sm:p-4 space-y-3">
          <div className="px-2 pb-2.5 border-b border-[var(--fc-border)] hidden lg:block">
            <p className="text-xs font-semibold tracking-wide" style={{ color: 'var(--fc-gold-ink)' }}>
              Super Admin
            </p>
            <p className="text-xs text-[var(--fc-ink-muted)] mt-0.5">Platform Control Centre</p>
          </div>

          <nav
            aria-label="Super Admin navigation"
            className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tour={`sa-nav-${item.id}`}
                  onClick={() => setSection(item.id)}
                  className="inline-flex items-center gap-2.5 px-3 py-2 text-xs sm:text-[13px] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 lg:w-full text-left font-medium"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--fc-accent)',
                          color: 'var(--fc-accent-ink)',
                        }
                      : { color: 'var(--fc-ink-secondary)' }
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="hidden lg:block pt-4 border-t border-[var(--fc-border)] px-2">
            <p className="text-[11px] text-[var(--fc-ink-muted)]">Signed in as Super Admin</p>
            <p className="text-sm font-medium text-[var(--fc-ink)] mt-0.5 truncate">{actor.displayName}</p>
            <p className="text-xs text-[var(--fc-ink-muted)] truncate">{actor.email}</p>
          </div>
        </div>
      </aside>

      <section className="min-w-0 space-y-6">
        <AcademicBanner
          image={FC_IMAGERY.campusBanner}
          imageAlt="University campus courtyard illuminated at blue-hour dusk"
          kicker="Super Admin Governance"
          title="Platform Control Centre"
          subtitle="Manage platform users, administrator privileges, security audit trails, system configuration, and operational health."
          compact
        />

        {section === 'overview' ? (
          <SuperAdminOverviewTab onNavigate={(target) => setSection(target as SuperAdminSection)} />
        ) : null}
        {section === 'users' ? <SuperAdminUsersTab actor={actor} /> : null}
        {section === 'admins' ? <SuperAdminAdminsTab actor={actor} mode="admins" /> : null}
        {section === 'permissions' ? (
          <SuperAdminAdminsTab actor={actor} mode="permissions" />
        ) : null}
        {section === 'oversight' ? <SuperAdminOversightTab /> : null}
        {section === 'config' ? <SuperAdminSystemTab actor={actor} mode="config" /> : null}
        {section === 'audit' ? <SuperAdminSystemTab actor={actor} mode="audit" /> : null}
        {section === 'maintenance' ? (
          <SuperAdminSystemTab actor={actor} mode="maintenance" />
        ) : null}
      </section>
    </div>
  );
}
