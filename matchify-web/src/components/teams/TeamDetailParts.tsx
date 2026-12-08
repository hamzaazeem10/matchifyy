import { Link } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { formatRelativeTime, getInitials } from '@/utils/formatters';
import type { TeamInvitationView, TeamMemberView, TeamRequestView } from '@/types';

interface MembersListProps {
  members: TeamMemberView[];
  maxMembers: number;
  viewerId: string;
  /** Captain only: show a Remove button for everyone but the captain. */
  canRemove: boolean;
  acting: boolean;
  onRemove: (member: TeamMemberView) => void;
}

export function MembersList({ members, maxMembers, viewerId, canRemove, acting, onRemove }: MembersListProps) {
  return (
    <Card>
      <CardHeader title="Members" description={`${members.length} of ${maxMembers}`} />
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {members.map((m) => (
          <li key={m.playerId} className="flex items-center gap-3 rounded-xl border border-border bg-surface-raised px-3 py-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-xs font-semibold text-text" aria-hidden="true">
              {getInitials(m.name)}
            </span>
            <Link to={`/players/${m.playerId}`} className="min-w-0 flex-1 truncate text-sm text-text hover:text-brand">
              {m.name}
            </Link>
            {m.isCaptain && <Badge tone="brand">Captain</Badge>}
            {m.playerId === viewerId && <Badge>You</Badge>}
            {canRemove && !m.isCaptain && (
              <Button size="sm" variant="ghost" disabled={acting} onClick={() => onRemove(m)} aria-label={`Remove ${m.name}`}>
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

interface RequestsPanelProps {
  requests: TeamRequestView[];
  invitations: TeamInvitationView[];
  full: boolean;
  acting: boolean;
  onAccept: (request: TeamRequestView) => void;
  onDecline: (request: TeamRequestView) => void;
  onCancelInvitation: (invitation: TeamInvitationView) => void;
}

export function CaptainPanel({ requests, invitations, full, acting, onAccept, onDecline, onCancelInvitation }: RequestsPanelProps) {
  return (
    <Card>
      <CardHeader title="Requests and invitations" description={requests.length > 0 ? `${requests.length} waiting for your answer` : 'Nothing waiting'} />

      {requests.length === 0 ? (
        <p className="text-sm text-text-muted">When players ask to join, you’ll see them here and get a notification.</p>
      ) : (
        <>
          {full && <p className="mb-3 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">Your team is full. You can still decline requests.</p>}
          <ul className="flex flex-col gap-3">
            {requests.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-raised p-3">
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
                  <Button size="sm" variant="secondary" icon={<X size={14} />} disabled={acting} onClick={() => onDecline(r)} aria-label={`Decline ${r.playerName}`}>
                    Decline
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {invitations.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-text-faint">Invited, awaiting an answer</h3>
          <ul className="flex flex-col gap-2">
            {invitations.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate text-text-muted">{i.playerName}</span>
                <Button size="sm" variant="ghost" disabled={acting} onClick={() => onCancelInvitation(i)} aria-label={`Cancel invitation for ${i.playerName}`}>
                  Cancel invite
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
