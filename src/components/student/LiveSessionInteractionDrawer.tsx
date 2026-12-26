import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BarChart2, MessageSquare, Send, X } from 'lucide-react';
import {
  liveMessageInputSchema,
  livePollInputSchema,
  liveQuestionAnswerSchema,
} from '../../domain/modulesEngine.ts';
import {
  answerLiveQuestion,
  castLivePollVote,
  closeLivePoll,
  createLivePoll,
  listLivePolls,
  listLiveSessionMessages,
  postLiveSessionMessage,
} from '../../services/modulesService.ts';
import type {
  LiveMessageKind,
  LivePoll,
  LivePollVote,
  LiveSession,
  LiveSessionMessage,
  UserProfile,
} from '../../types/domain.ts';

interface LiveSessionInteractionDrawerProps {
  cohortId: string;
  session: LiveSession;
  user: UserProfile;
  canModerate: boolean;
  onClose: () => void;
}

export function LiveSessionInteractionDrawer({
  cohortId,
  session,
  user,
  canModerate,
  onClose,
}: LiveSessionInteractionDrawerProps) {
  const [tab, setTab] = useState<'chat' | 'polls'>('chat');
  const [messages, setMessages] = useState<LiveSessionMessage[]>([]);
  const [polls, setPolls] = useState<Array<{ poll: LivePoll; votes: LivePollVote[] }>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [msgKind, setMsgKind] = useState<LiveMessageKind>('chat');
  const [msgBody, setMsgBody] = useState('');
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});

  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsText, setPollOptionsText] = useState('Yes\nNo\nNeed clarification');

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [msgs, plls] = await Promise.all([
        listLiveSessionMessages(cohortId, session.id),
        listLivePolls(cohortId, session.id),
      ]);
      setMessages(msgs);
      setPolls(plls);
    } catch (err) {
      console.error('Failed to load LIVE interaction data:', err);
      setErrorMsg('Unable to load session chat, Q&A, or polls.');
    } finally {
      setLoading(false);
    }
  }, [cohortId, session.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handlePostMessage = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = liveMessageInputSchema.safeParse({ kind: msgKind, body: msgBody });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Enter a valid message.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await postLiveSessionMessage({
        cohortId,
        sessionId: session.id,
        userId: user.uid,
        authorName: user.displayName || user.email,
        kind: parsed.data.kind,
        body: parsed.data.body,
      });
      setMsgBody('');
      await loadData();
    } catch (err) {
      console.error('Failed to post message:', err);
      setErrorMsg('Could not post message to this live session.');
    } finally {
      setBusy(false);
    }
  };

  const handleAnswer = async (messageId: string) => {
    const parsed = liveQuestionAnswerSchema.safeParse({ answerText: answerDrafts[messageId] ?? '' });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Enter a valid answer.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await answerLiveQuestion({
        cohortId,
        sessionId: session.id,
        messageId,
        answerText: parsed.data.answerText,
        actorUid: user.uid,
        actorName: user.displayName || user.email,
      });
      setAnswerDrafts((prev) => ({ ...prev, [messageId]: '' }));
      await loadData();
    } catch (err) {
      console.error('Failed to answer Q&A question:', err);
      setErrorMsg('Only facilitators, coaches, or administrators can post answers.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePoll = async (e: FormEvent) => {
    e.preventDefault();
    const options = pollOptionsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsed = livePollInputSchema.safeParse({ question: pollQuestion, options });
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message || 'Invalid poll setup.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await createLivePoll({
        cohortId,
        sessionId: session.id,
        question: parsed.data.question,
        options: parsed.data.options,
        actorUid: user.uid,
        actorName: user.displayName || user.email,
      });
      setPollQuestion('');
      setPollOptionsText('Yes\nNo\nNeed clarification');
      await loadData();
    } catch (err) {
      console.error('Failed to create poll:', err);
      setErrorMsg('Could not create live poll.');
    } finally {
      setBusy(false);
    }
  };

  const handleVote = async (pollId: string, optionIndex: number) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await castLivePollVote({
        cohortId,
        sessionId: session.id,
        pollId,
        userId: user.uid,
        optionIndex,
      });
      await loadData();
    } catch (err) {
      console.error('Failed to cast vote:', err);
      setErrorMsg('You may only vote once on an open poll.');
    } finally {
      setBusy(false);
    }
  };

  const handleClosePoll = async (pollId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await closeLivePoll({ cohortId, sessionId: session.id, pollId });
      await loadData();
    } catch (err) {
      console.error('Failed to close poll:', err);
      setErrorMsg('Could not close poll.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 border border-[var(--fc-border-strong)] bg-[var(--fc-surface-muted)] rounded-lg p-4 space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--fc-border)] pb-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
              tab === 'chat' ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface)]'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            Chat &amp; Q&amp;A ({messages.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('polls')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
              tab === 'polls' ? 'bg-[var(--fc-accent)] text-[var(--fc-accent-ink)]' : 'text-[var(--fc-ink-secondary)] hover:bg-[var(--fc-surface)]'
            }`}
          >
            <BarChart2 className="w-3.5 h-3.5" aria-hidden="true" />
            Polls ({polls.length})
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-[var(--fc-ink-muted)] hover:text-[var(--fc-ink)] cursor-pointer"
          aria-label="Close interaction panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {errorMsg ? (
        <div className="p-2.5 rounded border border-[var(--fc-danger-border)] bg-[var(--fc-danger-bg)] text-xs text-[var(--fc-danger-ink)]" role="alert">
          {errorMsg}
        </div>
      ) : null}

      {loading ? (
        <p className="text-xs text-[var(--fc-ink-muted)]">Loading session room...</p>
      ) : tab === 'chat' ? (
        <div className="space-y-4">
          <div className="max-h-64 overflow-y-auto space-y-2.5 pr-1">
            {messages.length === 0 ? (
              <p className="text-xs text-[var(--fc-ink-muted)]">No chat messages or Q&amp;A questions yet.</p>
            ) : (
              messages.map((m) => (
                <div key={m.id} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-md p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--fc-ink)]">{m.authorName}</span>
                    <span className={`font-medium ${m.kind === 'question' ? 'text-[var(--fc-accent-text)]' : 'text-[var(--fc-ink-muted)]'}`}>
                      {m.kind === 'question' ? 'Q&A Question' : 'Chat'}
                    </span>
                  </div>
                  <p className="text-[var(--fc-ink-secondary)] leading-relaxed">{m.body}</p>
                  {m.answerText ? (
                    <div className="mt-2 pt-2 border-t border-[var(--fc-border)] text-[var(--fc-forest-ink)]">
                      <span className="font-semibold">Answer ({m.answeredByName || 'Coach'}): </span>
                      <span>{m.answerText}</span>
                    </div>
                  ) : null}
                  {canModerate && m.kind === 'question' && !m.answerText ? (
                    <div className="flex items-center gap-2 pt-2">
                      <input
                        type="text"
                        value={answerDrafts[m.id] ?? ''}
                        onChange={(e) => setAnswerDrafts((prev) => ({ ...prev, [m.id]: e.target.value }))}
                        placeholder="Write facilitator/coach answer..."
                        className="flex-1 px-2.5 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded bg-[var(--fc-surface)]"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAnswer(m.id)}
                        className="px-3 py-1.5 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded cursor-pointer disabled:opacity-60"
                      >
                        Reply
                      </button>
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>

          <form onSubmit={(e) => void handlePostMessage(e)} className="flex flex-col sm:flex-row gap-2">
            <select
              value={msgKind}
              onChange={(e) => setMsgKind(e.target.value as LiveMessageKind)}
              className="px-2.5 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
            >
              <option value="chat">Chat</option>
              <option value="question">Q&amp;A Question</option>
            </select>
            <input
              type="text"
              value={msgBody}
              onChange={(e) => setMsgBody(e.target.value)}
              placeholder={msgKind === 'question' ? 'Ask a question for the facilitator...' : 'Share a comment...'}
              className="flex-1 px-3 py-2 text-xs border border-[var(--fc-border-strong)] rounded-md bg-[var(--fc-surface)]"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded-md cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Send
            </button>
          </form>
        </div>
      ) : (
        <div className="space-y-4">
          {canModerate ? (
            <form onSubmit={(e) => void handleCreatePoll(e)} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-md p-3.5 space-y-2.5">
              <p className="text-xs font-semibold text-[var(--fc-ink)]">Create live poll</p>
              <input
                type="text"
                required
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder="Poll question..."
                className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded"
              />
              <textarea
                rows={3}
                value={pollOptionsText}
                onChange={(e) => setPollOptionsText(e.target.value)}
                placeholder="One option per line (2–6 options)"
                className="w-full px-3 py-1.5 text-xs border border-[var(--fc-border-strong)] rounded"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 text-xs font-medium bg-[var(--fc-accent)] text-[var(--fc-accent-ink)] rounded cursor-pointer disabled:opacity-60"
              >
                Launch poll
              </button>
            </form>
          ) : null}

          {polls.length === 0 ? (
            <p className="text-xs text-[var(--fc-ink-muted)]">No polls launched for this session yet.</p>
          ) : (
            <div className="space-y-3">
              {polls.map(({ poll, votes }) => {
                const myVote = votes.find((v) => v.userId === user.uid);
                const totalVotes = votes.length;
                return (
                  <div key={poll.id} className="bg-[var(--fc-surface)] border border-[var(--fc-border)] rounded-md p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-[var(--fc-ink)]">{poll.question}</p>
                        <p className="text-[11px] text-[var(--fc-ink-muted)]">
                          {poll.status === 'open' ? 'Open for voting' : 'Closed'} · {totalVotes} vote(s) · 1 vote per participant
                        </p>
                      </div>
                      {canModerate && poll.status === 'open' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleClosePoll(poll.id)}
                          className="px-2.5 py-1 text-[11px] font-medium border border-[var(--fc-border-strong)] rounded hover:bg-[var(--fc-surface-muted)] cursor-pointer"
                        >
                          Close poll
                        </button>
                      ) : null}
                    </div>
                    <div className="space-y-1.5">
                      {poll.options.map((opt, idx) => {
                        const count = votes.filter((v) => v.optionIndex === idx).length;
                        const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                        const selected = myVote?.optionIndex === idx;
                        return (
                          <button
                            key={`${poll.id}_${idx}`}
                            type="button"
                            disabled={busy || Boolean(myVote) || poll.status !== 'open'}
                            onClick={() => void handleVote(poll.id, idx)}
                            className={`w-full text-left px-3 py-2 text-xs rounded border transition-colors ${
                              selected
                                ? 'border-[var(--fc-accent)] bg-[var(--fc-surface-tint)] font-semibold text-[var(--fc-ink)]'
                                : 'border-[var(--fc-border)] bg-[var(--fc-surface)] hover:bg-[var(--fc-canvas)] text-[var(--fc-ink-secondary)]'
                            } ${myVote || poll.status !== 'open' ? 'cursor-default' : 'cursor-pointer'}`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span>{opt}{selected ? ' (Your vote)' : ''}</span>
                              <span className="font-mono text-[11px] text-[var(--fc-ink-muted)] tabular-nums">
                                {count} ({pct}%)
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
