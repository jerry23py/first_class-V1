import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Calendar, Download, MessageSquare, Pin } from 'lucide-react';
import { isSafeHttpUrl } from '../../domain/engine.ts';
import {
  buildIcsEventContent,
  podCalendarEventInputSchema,
  podDiscussionInputSchema,
} from '../../domain/modulesEngine.ts';
import {
  createPodCalendarEvent,
  createPodDiscussionPost,
  listPodCalendarEvents,
  listPodDiscussions,
  togglePodDiscussionPin,
  triggerFileDownload,
} from '../../services/modulesService.ts';
import type {
  PodCalendarEvent,
  PodDiscussionPost,
  UserProfile,
} from '../../types/domain.ts';

interface PodCommunityHubProps {
  cohortId: string;
  podId: string;
  podName: string;
  user: UserProfile;
  canManage: boolean; // pod leader or admin
}

export function PodCommunityHub({
  cohortId,
  podId,
  podName,
  user,
  canManage,
}: PodCommunityHubProps) {
  const [discussions, setDiscussions] = useState<PodDiscussionPost[]>([]);
  const [events, setEvents] = useState<PodCalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [topic, setTopic] = useState('');
  const [body, setBody] = useState('');

  const [eventTitle, setEventTitle] = useState('');
  const [eventWhen, setEventWhen] = useState('');
  const [eventDuration, setEventDuration] = useState('45');
  const [eventUrl, setEventUrl] = useState('');
  const [eventNotes, setEventNotes] = useState('');

  const loadHub = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [disc, evts] = await Promise.all([
        listPodDiscussions(cohortId, podId),
        listPodCalendarEvents(cohortId, podId),
      ]);
      setDiscussions(disc);
      setEvents(evts);
    } catch (err) {
      console.error('Failed to load Study Pod hub:', err);
      setErrorMsg('Unable to load pod discussions or calendar events.');
    } finally {
      setLoading(false);
    }
  }, [cohortId, podId]);

  useEffect(() => {
    void loadHub();
  }, [loadHub]);

  const handlePostDiscussion = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = podDiscussionInputSchema.safeParse({ topic, body });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Enter a valid topic and message.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await createPodDiscussionPost({
        cohortId,
        podId,
        userId: user.uid,
        authorName: user.displayName || user.email,
        topic: parsed.data.topic,
        body: parsed.data.body,
      });
      setTopic('');
      setBody('');
      await loadHub();
    } catch (err) {
      console.error('Failed to post pod discussion:', err);
      setErrorMsg('Could not post discussion message.');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePin = async (post: PodDiscussionPost) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await togglePodDiscussionPin({
        cohortId,
        podId,
        postId: post.id,
        isPinned: !post.isPinned,
      });
      await loadHub();
    } catch (err) {
      console.error('Failed to toggle pin:', err);
      setErrorMsg('Only the Study Pod leader or an administrator can pin posts.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateEvent = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = podCalendarEventInputSchema.safeParse({
      title: eventTitle,
      scheduledAt: eventWhen,
      durationMinutes: Number(eventDuration),
      meetingUrl: eventUrl,
      notes: eventNotes,
    });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Check your calendar event details.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await createPodCalendarEvent({
        cohortId,
        podId,
        title: parsed.data.title,
        scheduledAt: parsed.data.scheduledAt,
        durationMinutes: parsed.data.durationMinutes,
        meetingUrl: parsed.data.meetingUrl,
        notes: parsed.data.notes,
        actorUid: user.uid,
        actorName: user.displayName || user.email,
      });
      setEventTitle('');
      setEventWhen('');
      setEventUrl('');
      setEventNotes('');
      await loadHub();
    } catch (err) {
      console.error('Failed to create pod event:', err);
      setErrorMsg('Only the Study Pod leader or an administrator can add pod events.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadIcs = (ev: PodCalendarEvent) => {
    const ics = buildIcsEventContent({
      uid: `pod_${podId}_${ev.id}`,
      title: `${podName}: ${ev.title}`,
      scheduledAt: ev.scheduledAt,
      durationMinutes: ev.durationMinutes,
      description: ev.notes || ev.meetingUrl || undefined,
      location: ev.meetingUrl || podName,
    });
    triggerFileDownload(ics, `${ev.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`, 'text/calendar;charset=utf-8');
  };

  if (loading) {
    return <p className="text-xs text-[var(--fc-ink-muted)]">Loading Study Pod discussions &amp; calendar...</p>;
  }

  return (
    <div className="space-y-6 pt-4 border-t border-[var(--fc-border)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-[var(--fc-ink)]">Study Pod Discussions &amp; Calendar</h4>
        <span className="text-[11px] text-[var(--fc-ink-muted)]">
          Peer accountability only — no academic grades or private records are exposed here (AT-12).
        </span>
      </div>

      {errorMsg ? (
        <div className="p-2.5 rounded border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        {/* Discussions */}
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--fc-ink)]">
            <MessageSquare className="w-3.5 h-3.5 text-[var(--fc-accent-text)]" aria-hidden="true" />
            Pod Discussions ({discussions.length})
          </div>
          <form onSubmit={(e) => void handlePostDiscussion(e)} className="bg-[var(--fc-surface-muted)] border border-[var(--fc-border)] rounded-md p-3 space-y-2">
            <input
              type="text"
              required
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Discussion topic..."
              className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
            />
            <textarea
              required
              rows={2}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Share a reflection, study tip, or accountability check-in..."
              className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-1.5 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded cursor-pointer disabled:opacity-60"
            >
              Post to pod
            </button>
          </form>

          {discussions.length === 0 ? (
            <p className="text-xs text-[var(--fc-ink-muted)]">No discussion posts yet.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {discussions.map((post) => (
                <div
                  key={post.id}
                  className={`border rounded-md p-3 text-xs space-y-1 ${
                    post.isPinned ? 'border-[var(--fc-accent)] bg-[#F4F7FB]' : 'border-[var(--fc-border)] bg-[var(--fc-surface)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--fc-ink)]">
                        {post.isPinned ? 'Pinned · ' : ''}{post.topic}
                      </p>
                      <p className="text-[11px] text-[var(--fc-ink-muted)]">{post.authorName}</p>
                    </div>
                    {canManage ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleTogglePin(post)}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--fc-accent-text)] hover:underline cursor-pointer"
                      >
                        <Pin className="w-3 h-3" aria-hidden="true" />
                        {post.isPinned ? 'Unpin' : 'Pin'}
                      </button>
                    ) : null}
                  </div>
                  <p className="text-[var(--fc-ink-secondary)] leading-relaxed">{post.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Calendar Events */}
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--fc-ink)]">
            <Calendar className="w-3.5 h-3.5 text-[var(--fc-accent-text)]" aria-hidden="true" />
            Pod Calendar ({events.length})
          </div>

          {canManage ? (
            <form onSubmit={(e) => void handleCreateEvent(e)} className="bg-[var(--fc-surface-muted)] border border-[var(--fc-border)] rounded-md p-3 space-y-2">
              <input
                type="text"
                required
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="Check-in title..."
                className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="datetime-local"
                  required
                  value={eventWhen}
                  onChange={(e) => setEventWhen(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                />
                <input
                  type="number"
                  min={10}
                  max={360}
                  required
                  value={eventDuration}
                  onChange={(e) => setEventDuration(e.target.value)}
                  placeholder="Minutes"
                  className="px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                />
              </div>
              <input
                type="url"
                value={eventUrl}
                onChange={(e) => setEventUrl(e.target.value)}
                placeholder="Optional https:// meeting link"
                className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
              />
              <input
                type="text"
                value={eventNotes}
                onChange={(e) => setEventNotes(e.target.value)}
                placeholder="Optional agenda notes"
                className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded cursor-pointer disabled:opacity-60"
              >
                Schedule pod event
              </button>
            </form>
          ) : null}

          {events.length === 0 ? (
            <p className="text-xs text-[var(--fc-ink-muted)]">No Study Pod check-ins scheduled yet.</p>
          ) : (
            <div className="space-y-2">
              {events.map((ev) => (
                <div key={ev.id} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-md p-3 text-xs space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[var(--fc-ink)]">{ev.title}</p>
                      <p className="text-[11px] text-[var(--fc-ink-muted)] font-mono tabular-nums">
                        {ev.scheduledAt.replace('T', ' ')} · {ev.durationMinutes} min
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownloadIcs(ev)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      .ics
                    </button>
                  </div>
                  {ev.notes ? <p className="text-[var(--fc-ink-secondary)]">{ev.notes}</p> : null}
                  {ev.meetingUrl && isSafeHttpUrl(ev.meetingUrl) ? (
                    <a
                      href={ev.meetingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--fc-accent-text)] hover:underline inline-block"
                    >
                      Join meeting link
                    </a>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
