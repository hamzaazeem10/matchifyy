import { Link } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { AttendanceBadge } from '@/components/bookings/AttendanceBadge';
import { formatRelativeTime, getInitials } from '@/utils/formatters';
import type { MatchPlayerView, MatchRequestView } from '@/types';

export function PlayersList({ players, viewerId, maxPlayers, showAttendance }: { players: MatchPlayerView[]; viewerId: string; maxPlayers: number; showAttendance?: boolean }) {
  const empty = Math.max(0, maxPlayers - players.length);
  return (
    <Card>
      <CardHeader title="Players" description={`${players.length} of ${maxPlayers} spots filled`} />
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {players.map((p) => (
          <li key={p.playerId} className="flex items-center gap-3 rounded-xl border border-border bg-surface-raised px-3 py-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-xs font-semibold text-text" aria-hidden="true">
              {getInitials(p.name)}
            </span>
            <Link to={`/players/${p.playerId}`} className="min-w-0 flex-1 truncate text-sm text-text hover:text-brand">
              {p.name}
            </Link>
            {p.isOrganizer && <Badge tone="brand">Organiser</Badge>}
            {p.playerId === viewerId && <Badge>You</Badge>}
            {showAttendance && <AttendanceBadge state={p.attendance} />}
          </li>
        ))}
        {Array.from({ length: empty }, (_, i) => (
          <li key={`open-${i}`} className="flex items-center gap-3 rounded-xl border border-dashed border-border px-3 py-2.5 text-sm text-text-faint">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-dashed border-border" aria-hidden="true">
              ?
            </span>
            Open spot
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface RequestsPanelProps {
  requests: MatchRequestView[];
  full: boolean;
  acting: boolean;
  onAccept: (request: MatchRequestView) => void;
  onReject: (request: MatchRequestView) => void;
}

export function JoinRequestsPanel({ requests, full, acting, onAccept, onReject }: RequestsPanelProps) {
  const pending = requests.filter((r) => r.status === 'pending');
  const history = requests.filter((r) => r.status !== 'pending');

  return (
    <Card>
      <CardHeader title="Join requests" description={pending.length > 0 ? `${pending.length} waiting for your answer` : 'No requests waiting'} />
      {pending.length === 0 ? (
        <p className="py-3 text-sm text-text-muted">When players ask to join, you’ll see them here and get a notification.</p>
      ) : (
        <>
          {full && <p className="mb-3 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">The match is full. You can still decline requests.</p>}
          <ul className="flex flex-col gap-3">
            {pending.map((r) => (
              <li key={r.id} className="rounded-xl border border-border bg-surface-raised p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <Link to={`/players/${r.playerId}`} className="block truncate text-sm text-text hover:text-brand" aria-label={`View ${r.playerName}'s profile`}>
                      {r.playerName}
                    </Link>
                    <p className="text-xs text-text-faint">Asked {formatRelativeTime(r.createdAt)}</p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" icon={<Check size={14} />} disabled={acting || full} onClick={() => onAccept(r)} aria-label={`Accept ${r.playerName}`}>
                      Accept
                    </Button>
                    <Button size="sm" variant="secondary" icon={<X size={14} />} disabled={acting} onClick={() => onReject(r)} aria-label={`Decline ${r.playerName}`}>
                      Decline
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {history.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-text-faint">Answered</h3>
          <ul className="flex flex-col gap-2">
            {history.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate text-text-muted">{r.playerName}</span>
                <Badge tone={r.status === 'accepted' ? 'brand' : 'neutral'}>{r.status === 'accepted' ? 'Accepted' : 'Declined'}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

interface AttendancePanelProps {
  players: MatchPlayerView[];
  acting: boolean;
  onMark: (playerId: string, attended: boolean | null) => void;
  onMarkAllPresent: () => void;
}

/** The organizer's controls once a match has been played. Attendance is separate from the booking itself. */
export function AttendancePanel({ players: everyone, acting, onMark, onMarkAllPresent }: AttendancePanelProps) {
  // The organizer's own attendance is recorded by the facility on their court booking, not here.
  const players = everyone.filter((p) => !p.isOrganizer);
  const unmarked = players.filter((p) => p.attendance === 'not_marked').length;
  return (
    <Card>
      <CardHeader
        title="Attendance"
        description={players.length === 0 ? 'Nobody else joined this match' : unmarked > 0 ? `${unmarked} still to mark` : 'Everyone is marked'}
        action={
          unmarked > 0 ? (
            <Button size="sm" variant="secondary" disabled={acting} onClick={onMarkAllPresent}>
              Mark all present
            </Button>
          ) : undefined
        }
      />
      <p className="mb-3 text-xs text-text-muted">Mark who actually turned up, within 7 days of the match. It feeds each player’s reliability score, and a no-show is told.</p>
      <ul className="flex flex-col gap-2">
        {players.map((p) => (
          <li key={p.playerId} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-raised px-3 py-2.5">
            <span className="min-w-0 truncate text-sm text-text">{p.name}</span>
            <div role="group" aria-label={`Attendance for ${p.name}`} className="flex shrink-0 gap-1.5">
              <Button size="sm" variant={p.attendance === 'present' ? 'primary' : 'secondary'} aria-pressed={p.attendance === 'present'} disabled={acting} onClick={() => onMark(p.playerId, p.attendance === 'present' ? null : true)}>
                Present
              </Button>
              <Button size="sm" variant={p.attendance === 'absent' ? 'danger' : 'secondary'} aria-pressed={p.attendance === 'absent'} disabled={acting} onClick={() => onMark(p.playerId, p.attendance === 'absent' ? null : false)}>
                Absent
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
