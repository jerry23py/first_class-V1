import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Calendar, Download, ExternalLink, Users } from 'lucide-react';
import { isSafeHttpUrl } from '../../domain/engine.ts';
import {
  ALUMNI_EVENT_TYPE_LABELS,
  alumniEventInputSchema,
  alumniProfileInputSchema,
  buildIcsEventContent,
  filterActiveAlumniEvents,
} from '../../domain/modulesEngine.ts';
import {
  createAlumniEvent,
  getMyAlumniProfile,
  listAlumniEvents,
  listPublicAlumniProfiles,
  saveMyAlumniProfile,
  triggerFileDownload,
  updateAlumniEventStatus,
} from '../../services/modulesService.ts';
import type {
  AlumniEvent,
  AlumniEventType,
  AlumniProfile,
  UserProfile,
} from '../../types/domain.ts';

interface AlumniHubViewProps {
  user: UserProfile;
  isAdmin?: boolean;
}

export function AlumniHubView({ user, isAdmin = false }: AlumniHubViewProps) {
  const [directory, setDirectory] = useState<AlumniProfile[]>([]);
  const [events, setEvents] = useState<AlumniEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [profileForm, setProfileForm] = useState({
    displayName: user.displayName || '',
    programmeTitle: '',
    graduationCohortName: '',
    department: '',
    headline: '',
    interestsText: '',
    availableForMentoring: false,
    optInPublic: false,
  });

  const [eventForm, setEventForm] = useState({
    title: '',
    eventType: 'networking' as AlumniEventType,
    scheduledAt: '',
    durationMinutes: '60',
    locationOrRemote: 'Remote / Online',
    registrationUrl: '',
    description: '',
    status: 'published' as AlumniEvent['status'],
  });

  const loadAlumni = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [dir, myProf, evts] = await Promise.all([
        listPublicAlumniProfiles(),
        getMyAlumniProfile(user.uid),
        listAlumniEvents(isAdmin),
      ]);
      setDirectory(dir);
      setEvents(isAdmin ? evts : filterActiveAlumniEvents(evts));
      if (myProf) {
        setProfileForm({
          displayName: myProf.displayName,
          programmeTitle: myProf.programmeTitle,
          graduationCohortName: myProf.graduationCohortName,
          department: myProf.department,
          headline: myProf.headline,
          interestsText: (myProf.interests ?? []).join(', '),
          availableForMentoring: myProf.availableForMentoring,
          optInPublic: myProf.optInPublic,
        });
      }
    } catch (err) {
      console.error('Failed to load Alumni Hub:', err);
      setErrorMsg('Unable to load the Alumni directory or events right now.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, user.uid]);

  useEffect(() => {
    void loadAlumni();
  }, [loadAlumni]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const parsed = alumniProfileInputSchema.safeParse({
      displayName: profileForm.displayName,
      programmeTitle: profileForm.programmeTitle,
      graduationCohortName: profileForm.graduationCohortName,
      department: profileForm.department,
      headline: profileForm.headline,
      interests: profileForm.interestsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      availableForMentoring: profileForm.availableForMentoring,
      optInPublic: profileForm.optInPublic,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check your alumni profile details.');
      return;
    }
    setBusy(true);
    try {
      await saveMyAlumniProfile({ userId: user.uid, ...parsed.data });
      setNoticeMsg(
        parsed.data.optInPublic
          ? 'Your non-PII Alumni profile is now visible in the directory.'
          : 'Your Alumni profile was saved privately (hidden from the public directory).',
      );
      await loadAlumni();
    } catch (err) {
      console.error('Failed to save Alumni profile:', err);
      setErrorMsg('Could not save your Alumni profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateEvent = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNoticeMsg(null);
    const parsed = alumniEventInputSchema.safeParse({
      ...eventForm,
      durationMinutes: Number(eventForm.durationMinutes),
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Invalid alumni event details.');
      return;
    }
    setBusy(true);
    try {
      await createAlumniEvent({
        ...parsed.data,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      setEventForm({
        title: '',
        eventType: 'networking',
        scheduledAt: '',
        durationMinutes: '60',
        locationOrRemote: 'Remote / Online',
        registrationUrl: '',
        description: '',
        status: 'published',
      });
      setNoticeMsg(`Created Alumni event "${parsed.data.title}".`);
      await loadAlumni();
    } catch (err) {
      console.error('Failed to create Alumni event:', err);
      setErrorMsg('Could not create Alumni event.');
    } finally {
      setBusy(false);
    }
  };

  const handleEventStatus = async (eventId: string, status: AlumniEvent['status']) => {
    setBusy(true);
    try {
      await updateAlumniEventStatus({
        eventId,
        status,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      await loadAlumni();
    } catch (err) {
      console.error('Failed to update event status:', err);
      setErrorMsg('Could not update event status.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadIcs = (ev: AlumniEvent) => {
    const ics = buildIcsEventContent({
      uid: `alumni_${ev.id}`,
      title: ev.title,
      scheduledAt: ev.scheduledAt,
      durationMinutes: ev.durationMinutes,
      description: ev.description,
      location: ev.locationOrRemote,
    });
    triggerFileDownload(ics, `${ev.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`, 'text/calendar;charset=utf-8');
  };

  if (loading) {
    return <p className="text-xs text-[var(--fc-ink-muted)]">Loading Alumni directory &amp; events...</p>;
  }

  return (
    <div className="space-y-6">
      {errorMsg ? (
        <div className="p-3 rounded-md border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}
      {noticeMsg ? (
        <div className="p-3 rounded-md border border-[var(--fc-forest-border)] bg-[var(--fc-forest-bg)] text-xs text-[var(--fc-forest-ink)]" role="status">
          {noticeMsg}
        </div>
      ) : null}

      <div className="grid xl:grid-cols-[1fr_1.2fr] gap-6 items-start">
        {/* Opt-in non-PII profile editor (student/alumni) OR Event Creator (admin) */}
        {isAdmin ? (
          <form onSubmit={(e) => void handleCreateEvent(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[var(--fc-ink)]">Create Alumni Event (Module 18)</h3>
            <input
              type="text"
              required
              value={eventForm.title}
              onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
              placeholder="Event title"
              className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={eventForm.eventType}
                onChange={(e) => setEventForm({ ...eventForm, eventType: e.target.value as AlumniEventType })}
                className="px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
              >
                {(Object.keys(ALUMNI_EVENT_TYPE_LABELS) as AlumniEventType[]).map((k) => (
                  <option key={k} value={k}>
                    {ALUMNI_EVENT_TYPE_LABELS[k]}
                  </option>
                ))}
              </select>
              <select
                value={eventForm.status}
                onChange={(e) => setEventForm({ ...eventForm, status: e.target.value as AlumniEvent['status'] })}
                className="px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
              >
                <option value="published">Published</option>
                <option value="draft">Draft</option>
                <option value="archived">Archived</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="datetime-local"
                required
                value={eventForm.scheduledAt}
                onChange={(e) => setEventForm({ ...eventForm, scheduledAt: e.target.value })}
                className="px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
              />
              <input
                type="number"
                min={15}
                max={480}
                required
                value={eventForm.durationMinutes}
                onChange={(e) => setEventForm({ ...eventForm, durationMinutes: e.target.value })}
                placeholder="Duration (min)"
                className="px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
              />
            </div>
            <input
              type="text"
              required
              value={eventForm.locationOrRemote}
              onChange={(e) => setEventForm({ ...eventForm, locationOrRemote: e.target.value })}
              placeholder="Location or Remote link label"
              className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
            <input
              type="url"
              value={eventForm.registrationUrl}
              onChange={(e) => setEventForm({ ...eventForm, registrationUrl: e.target.value })}
              placeholder="Optional https:// RSVP URL"
              className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
            <textarea
              required
              rows={3}
              value={eventForm.description}
              onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })}
              placeholder="Event summary & leadership/networking focus..."
              className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-60"
            >
              {busy ? 'Saving...' : 'Save alumni event'}
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void handleSaveProfile(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-[var(--fc-ink)]">My Opt-in Alumni Profile</h3>
              <p className="text-[11px] text-[var(--fc-ink-muted)] mt-0.5">
                Email addresses and phone numbers are never stored or displayed in the directory.
              </p>
            </div>
            <input
              type="text"
              required
              value={profileForm.displayName}
              onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })}
              placeholder="Display name"
              className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={profileForm.programmeTitle}
                onChange={(e) => setProfileForm({ ...profileForm, programmeTitle: e.target.value })}
                placeholder="Programme title"
                className="px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
              />
              <input
                type="text"
                required
                value={profileForm.graduationCohortName}
                onChange={(e) => setProfileForm({ ...profileForm, graduationCohortName: e.target.value })}
                placeholder="Cohort (e.g., 2026 Cohort A)"
                className="px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
              />
            </div>
            <input
              type="text"
              required
              value={profileForm.department}
              onChange={(e) => setProfileForm({ ...profileForm, department: e.target.value })}
              placeholder="Department / Discipline"
              className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
            <input
              type="text"
              required
              value={profileForm.headline}
              onChange={(e) => setProfileForm({ ...profileForm, headline: e.target.value })}
              placeholder="Brief headline (e.g., Research fellow focused on energy systems)"
              className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
            <input
              type="text"
              value={profileForm.interestsText}
              onChange={(e) => setProfileForm({ ...profileForm, interestsText: e.target.value })}
              placeholder="Interests (comma-separated, up to 8)"
              className="w-full px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md"
            />
            <label className="flex items-center gap-2 text-xs text-[var(--fc-ink-secondary)]">
              <input
                type="checkbox"
                checked={profileForm.availableForMentoring}
                onChange={(e) => setProfileForm({ ...profileForm, availableForMentoring: e.target.checked })}
              />
              Open to peer/alumni conversations
            </label>
            <label className="flex items-center gap-2 text-xs text-[var(--fc-ink-secondary)]">
              <input
                type="checkbox"
                checked={profileForm.optInPublic}
                onChange={(e) => setProfileForm({ ...profileForm, optInPublic: e.target.checked })}
              />
              List my non-PII profile in the Alumni Directory
            </label>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-60"
            >
              {busy ? 'Saving...' : 'Save directory preferences'}
            </button>
          </form>
        )}

        {/* Events & Directory Lists */}
        <div className="space-y-6">
          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
              <Calendar className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              Alumni Events ({events.length})
            </div>
            {events.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No Alumni events published yet.</p>
            ) : (
              <div className="space-y-3">
                {events.map((ev) => (
                  <div key={ev.id} className="border border-[var(--fc-border)] rounded-md p-3.5 text-xs space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[var(--fc-ink)]">{ev.title}</p>
                        <p className="text-[11px] text-[var(--fc-ink-muted)]">
                          {ALUMNI_EVENT_TYPE_LABELS[ev.eventType]} · {ev.scheduledAt.replace('T', ' ')} ({ev.durationMinutes} min) · {ev.locationOrRemote}
                          {isAdmin ? ` · [${ev.status}]` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownloadIcs(ev)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        .ics
                      </button>
                    </div>
                    <p className="text-[var(--fc-ink-secondary)] leading-relaxed">{ev.description}</p>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {ev.registrationUrl && isSafeHttpUrl(ev.registrationUrl) ? (
                        <a
                          href={ev.registrationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--fc-accent-text)] hover:underline"
                        >
                          Registration link <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ) : null}
                      {isAdmin ? (
                        <div className="flex items-center gap-2">
                          {ev.status !== 'published' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleEventStatus(ev.id, 'published')}
                              className="text-[11px] text-[var(--fc-forest-ink)] hover:underline cursor-pointer"
                            >
                              Publish
                            </button>
                          ) : null}
                          {ev.status !== 'archived' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleEventStatus(ev.id, 'archived')}
                              className="text-[11px] text-[var(--fc-ink-muted)] hover:underline cursor-pointer"
                            >
                              Archive
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fc-ink)]">
              <Users className="w-4 h-4 text-[var(--fc-accent-text)]" aria-hidden="true" />
              Opt-in Alumni Directory ({directory.length})
            </div>
            {directory.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No members have opted into the public Alumni directory yet.</p>
            ) : (
              <div className="divide-y divide-[#E5E9EE]">
                {directory.map((al) => (
                  <div key={al.userId} className="py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--fc-ink)]">{al.displayName}</span>
                      <span className="text-[11px] text-[var(--fc-ink-muted)]">
                        {al.graduationCohortName} · {al.department}
                      </span>
                    </div>
                    <p className="text-[var(--fc-ink-secondary)]">{al.headline}</p>
                    <p className="text-[11px] text-[var(--fc-ink-muted)]">
                      {al.programmeTitle}
                      {al.availableForMentoring ? ' · Open to conversations' : ''}
                      {al.interests?.length ? ` · ${al.interests.join(', ')}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
