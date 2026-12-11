import { useState } from 'react';
import { BrainCircuit, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { aiService, DAY_NAMES, hourLabel } from '@/services/aiService';
import { formatRelativeTime } from '@/utils/formatters';
import type { AiStatus, ModelVersion } from '@/types';

const MODEL_INFO: Record<string, { name: string; what: string; metric: string }> = {
  noshow: { name: 'No-show prediction', what: 'Chance each booking ends in a no-show; reminders at 50%, owner alerts at 60%.', metric: 'log_loss' },
  demand: { name: 'Demand forecast', what: 'Chance each upcoming slot gets booked; busy-day alerts for owners.', metric: 'log_loss' },
  recommend: { name: 'Recommendations', what: 'Facilities players may like, from where similar players book.', metric: 'hit_rate' },
  chatbot: { name: 'Assistant topics', what: 'Which of 22 topics a question is about (English and Roman Urdu).', metric: 'macro_f1' },
};
const TARGET_KEY: Record<string, string> = { noshow: 'noshow', demand: 'demand', chatbot: 'chatbot' };
const EVENT_LABEL: Record<string, string> = {
  recommendation: 'Facility recommendations',
  slot_suggestion: 'Slot suggestions',
  alternative: 'Alternatives when a slot was taken',
  match_found: '“A match needs players”',
  match_invitation: 'Match invitations',
  player_suggestions: 'Suggested-player lists',
  rematch_suggestion: 'Rematch suggestions',
  rematch_challenge: 'Rematch challenges',
  noshow_reminder: 'No-show reminders',
  noshow_owner_alert: 'High-risk alerts to owners',
  peak_hour_warning: 'Peak-hour warnings',
  demand_surge: 'Busy-day alerts',
};
const NOTE_LABEL: Record<string, string> = {
  slot_suggestion: 'Your usual time is open',
  peak_hour: 'Your usual slot is filling fast',
  match_found: 'A match near you needs players',
  demand_surge: 'Busy day ahead (owners)',
  injury_advisory: 'Consider a rest day',
  rematch_challenge: 'Rematch challenge received',
};

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${Math.round(v * 100)}%`);
const num = (v: number | null | undefined, d = 3) => (v === null || v === undefined ? '–' : String(Math.round(v * 10 ** d) / 10 ** d));

function Metric({ m, label }: { m?: Record<string, number | null> | null; label: string }) {
  if (!m) return null;
  const keys = ['log_loss', 'auc', 'recall_at_reminder', 'accuracy', 'macro_f1', 'answered_by_script', 'hit_rate', 'baseline_hit_rate'].filter((k) => m[k] !== undefined && m[k] !== null);
  if (!keys.length) return null;
  return (
    <p className="text-xs text-text-muted">
      <span className="text-text-faint">{label}:</span> {keys.map((k) => `${k.replace(/_/g, ' ')} ${num(m[k])}`).join(' · ')}
    </p>
  );
}

function ModelCard({ id, entry, target }: { id: string; entry: { live: ModelVersion | null; history: ModelVersion[] }; target?: number }) {
  const info = MODEL_INFO[id] ?? { name: id, what: '', metric: '' };
  const live = entry.live;
  const [showHistory, setShowHistory] = useState(false);
  const share = live?.data?.real_share ?? null;
  return (
    <Card aria-label={info.name}>
      <CardHeader title={info.name} description={info.what} action={live ? <Badge tone="brand">Live</Badge> : <Badge>Not trained</Badge>} />
      {live && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-text">
            Trained {formatRelativeTime(live.trained_at)} ({live.reason}) on {live.data.real_rows ?? 0} real {id === 'chatbot' ? 'questions' : id === 'recommend' ? 'player–facility pairs' : 'rows'}
            {live.data.synthetic_rows ? ` and ${live.data.synthetic_rows} synthetic` : ''}.
          </p>
          {share !== null && id !== 'recommend' && (
            <div>
              <div className="flex justify-between text-xs text-text-muted">
                <span>Real data share</span>
                <span>
                  {pct(share)}
                  {target ? ` (synthetic stops at ${target} real rows)` : ''}
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-raised" role="progressbar" aria-label="Real data share" aria-valuenow={Math.round((share ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-brand" style={{ width: `${Math.round((share ?? 0) * 100)}%` }} />
              </div>
            </div>
          )}
          {live.metrics.evaluated_on && <p className="text-xs text-text-faint">Tested on {live.metrics.evaluated_on}</p>}
          <Metric m={live.metrics.candidate} label="This model" />
          <Metric m={live.metrics.baseline} label="Naive baseline" />
          <p className="text-xs text-text-muted">{live.decision}</p>
          {entry.history.length > 1 && (
            <button type="button" className="self-start text-xs text-brand hover:underline" onClick={() => setShowHistory((s) => !s)} aria-expanded={showHistory}>
              {showHistory ? 'Hide' : 'Show'} recent attempts ({entry.history.length})
            </button>
          )}
          {showHistory && (
            <ul className="flex flex-col gap-1.5 border-t border-border pt-2">
              {entry.history.map((h) => (
                <li key={h.version} className="text-xs text-text-muted">
                  <Badge tone={h.promoted ? 'brand' : 'neutral'}>{h.promoted ? 'Promoted' : 'Kept old'}</Badge> {formatRelativeTime(h.trained_at)} · {h.decision}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function QuestionsToLabel() {
  const toast = useToast();
  const { state, reload } = useLoad(() => aiService.questionsToLabel(), 'questions');
  const [chosen, setChosen] = useState<Record<string, string>>({});
  if (state.status !== 'ready') return state.status === 'loading' ? <Skeleton className="h-32" /> : null;
  const { intents, questions } = state.data;
  return (
    <Card aria-label="Questions to label">
      <CardHeader title="Questions the assistant wasn’t sure about" description="Pick the right topic and the next retraining learns from it" />
      {questions.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing to label.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {questions.map((q) => (
            <li key={q.id} className="flex flex-wrap items-end justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-text">“{q.text}”</p>
                <p className="text-xs text-text-faint">
                  {q.guess ? `Guessed ${intents.find((i) => i.id === q.guess)?.label ?? q.guess} (${pct(q.confidence)})` : 'No guess'} · {formatRelativeTime(q.createdAt)}
                </p>
              </div>
              <div className="flex items-end gap-2">
                <div className="w-52">
                  <Select label="Topic" value={chosen[q.id] ?? q.guess ?? ''} onChange={(e) => setChosen((c) => ({ ...c, [q.id]: e.target.value }))}>
                    <option value="">Choose…</option>
                    {intents.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.label}
                      </option>
                    ))}
                    <option value="ignore">Not about Matchify (ignore)</option>
                  </Select>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!(chosen[q.id] ?? q.guess)}
                  onClick={async () => {
                    try {
                      await aiService.labelQuestion(q.id, chosen[q.id] ?? q.guess!);
                      toast({ title: 'Labelled', tone: 'success' });
                      reload();
                    } catch (err) {
                      toast({ title: 'Couldn’t save', description: err instanceof Error ? err.message : '', tone: 'error' });
                    }
                  }}
                >
                  Save
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Summary({ s }: { s: AiStatus }) {
  const a = s.assistant;
  const b = s.behaviour;
  const shown = (kind: string) => s.events.find((e) => e.kind === kind && e.action === 'shown')?.n ?? 0;
  const used = (kind: string) => s.events.filter((e) => e.kind === kind && (e.action === 'opened' || e.action === 'booked' || e.action === 'accepted')).reduce((t, e) => t + e.n, 0);
  const kinds = [...new Set(s.events.map((e) => e.kind))];
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card aria-label="Assistant">
        <CardHeader title="Assistant, last 30 days" />
        <dl className="grid grid-cols-2 gap-y-2 text-sm">
          <dt className="text-text-muted">Questions</dt>
          <dd className="text-right text-text">{a.questions}</dd>
          <dt className="text-text-muted">Answered by script</dt>
          <dd className="text-right text-text">{a.questions ? pct(a.scripted / a.questions) : '–'}</dd>
          <dt className="text-text-muted">Answered by the LLM</dt>
          <dd className="text-right text-text">{a.llm}</dd>
          <dt className="text-text-muted">Not understood</dt>
          <dd className="text-right text-text">{a.unsure}</dd>
          <dt className="text-text-muted">Helpful / not</dt>
          <dd className="text-right text-text">
            {a.helpful} / {a.unhelpful}
          </dd>
          <dt className="text-text-muted">Passed to support</dt>
          <dd className="text-right text-text">{a.handoffs}</dd>
        </dl>
      </Card>
      <Card aria-label="Suggestions">
        <CardHeader title="Suggestions, last 30 days" description="Shown, and opened or used" />
        {kinds.length === 0 ? (
          <p className="text-sm text-text-muted">None yet.</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {kinds.map((k) => (
              <li key={k} className="flex justify-between gap-2">
                <span className="text-text-muted">{EVENT_LABEL[k] ?? k}</span>
                <span className="text-text">
                  {shown(k) || s.events.filter((e) => e.kind === k && e.action === 'sent').reduce((t, e) => t + e.n, 0)} → {used(k)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {s.notifications.length > 0 && (
          <>
            <p className="mt-4 text-xs font-medium text-text-faint">Smart notifications sent</p>
            <ul className="mt-1 flex flex-col gap-1 text-sm">
              {s.notifications.map((n) => (
                <li key={n.kind} className="flex justify-between gap-2">
                  <span className="text-text-muted">{NOTE_LABEL[n.kind] ?? n.kind}</span>
                  <span className="text-text">{n.n}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      <Card aria-label="How players book">
        <CardHeader title="How players book" description={`Last 60 days, no names${b.bookings ? ` · ${b.bookings} bookings` : ''}`} />
        <dl className="grid grid-cols-2 gap-y-2 text-sm">
          <dt className="text-text-muted">Busiest time</dt>
          <dd className="text-right text-text">{b.busiest_day && b.busiest_hour !== null ? `${DAY_NAMES[b.busiest_day]} ${hourLabel(b.busiest_hour)}` : '–'}</dd>
          <dt className="text-text-muted">Booked ahead (avg)</dt>
          <dd className="text-right text-text">{b.avg_lead_hours === null ? '–' : `${Math.round(b.avg_lead_hours)} h`}</dd>
          <dt className="text-text-muted">Paid in advance</dt>
          <dd className="text-right text-text">{pct(b.prepaid_share)}</dd>
          <dt className="text-text-muted">Came back to book again</dt>
          <dd className="text-right text-text">{pct(b.repeat_share)}</dd>
          <dt className="text-text-muted">Weekend share</dt>
          <dd className="text-right text-text">{pct(b.weekend_share)}</dd>
          <dt className="text-text-muted">No-show rate</dt>
          <dd className="text-right text-text">{pct(b.noshow_rate)}</dd>
          <dt className="text-text-muted">Cancelled by players</dt>
          <dd className="text-right text-text">
            {pct(b.cancel_rate)}
            {b.late_cancel_share != null && <span className="text-text-faint"> ({pct(b.late_cancel_share)} within 24 h)</span>}
          </dd>
          <dt className="text-text-muted">Top sports</dt>
          <dd className="text-right text-text">{b.top_sports?.length ? b.top_sports.map((t) => `${t.sport} ${pct(t.share)}`).join(', ') : '–'}</dd>
        </dl>
      </Card>
    </div>
  );
}

/** The AI service: what each model learnt from, how well it tests, retraining, and how the AI features are used. */
export function AdminAi() {
  const toast = useToast();
  const { state, reload } = useLoad(() => aiService.status(), 'ai-status');
  const [retraining, setRetraining] = useState(false);

  async function retrain() {
    setRetraining(true);
    try {
      await aiService.retrain();
      toast({ title: 'Retraining started', description: 'It runs in the background; refresh in a minute to see the results.', tone: 'success' });
      reload();
    } catch (err) {
      toast({ title: 'Couldn’t start retraining', description: err instanceof Error ? err.message : '', tone: 'error' });
    } finally {
      setRetraining(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">AI</h1>
          <p className="mt-1 text-sm text-text-muted">Models learn from Matchify’s own bookings and questions, and only go live when they test at least as well as the current one.</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} onClick={reload}>
            Refresh
          </Button>
          {state.status === 'ready' && state.data.service.reachable && (
            <Button size="sm" icon={<BrainCircuit size={14} />} onClick={retrain} disabled={retraining || state.data.retraining?.status === 'running'}>
              {state.data.retraining?.status === 'running' ? 'Retraining…' : 'Retrain now'}
            </Button>
          )}
        </div>
      </div>

      {state.status === 'loading' ? (
        <Skeleton className="h-64" />
      ) : state.status === 'error' ? (
        <ErrorState title="We couldn’t load the AI status" onRetry={reload} />
      ) : (
        <>
          <Card aria-label="AI service">
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone={state.data.service.reachable ? 'brand' : state.data.service.configured ? 'danger' : 'neutral'} dot>
                {state.data.service.reachable ? 'AI service connected' : state.data.service.configured ? 'AI service not answering' : 'AI service not set up'}
              </Badge>
              <Badge tone={state.data.llm ? 'brand' : 'neutral'}>{state.data.llm ? 'Chat model on' : 'No chat model (scripted answers only)'}</Badge>
              {state.data.llmProviders?.providers
                .filter((p) => p.configured && (p.name === state.data.llmProviders!.provider || p.name === state.data.llmProviders!.fallback))
                .map((p) => (
                  <Badge key={p.name} tone={p.resting ? 'warning' : 'neutral'}>
                    {p.name === state.data.llmProviders!.provider ? 'Main' : 'Backup'}: {p.name} · {p.model}
                    {p.resting ? ' (paused after an error)' : ''}
                  </Badge>
                ))}
              {state.data.data && (
                <span className="text-xs text-text-muted">
                  Real data: {state.data.data.bookings} bookings by {state.data.data.players_who_booked} players, {state.data.data.labelled_sessions} sessions with attendance, {state.data.data.past_slots} past slots
                </span>
              )}
            </div>
            {!state.data.service.reachable && (
              <p className="mt-2 text-sm text-text-muted">Every AI feature still works with simpler rule-based answers (estimates from reliability and booking history, keyword matching in the assistant) until it’s back.</p>
            )}
            {state.data.retraining && state.data.retraining.status !== 'idle' && (
              <p className="mt-2 text-xs text-text-muted">
                Last retraining: {state.data.retraining.status}
                {state.data.retraining.finished_at ? ` ${formatRelativeTime(state.data.retraining.finished_at)}` : ''}
                {state.data.retraining.seconds ? ` in ${state.data.retraining.seconds}s` : ''}
                {state.data.retraining.errors && Object.keys(state.data.retraining.errors).length ? ` · failed: ${Object.keys(state.data.retraining.errors).join(', ')}` : ''}
              </p>
            )}
          </Card>

          {state.data.models && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {Object.entries(state.data.models).map(([id, entry]) => (
                <ModelCard key={id} id={id} entry={entry} target={TARGET_KEY[id] ? state.data.realDataTarget?.[TARGET_KEY[id]!] : undefined} />
              ))}
            </div>
          )}

          <Summary s={state.data} />
          <QuestionsToLabel />
        </>
      )}
    </div>
  );
}
