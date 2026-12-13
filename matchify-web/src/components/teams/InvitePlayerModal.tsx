import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useToast } from '@/hooks/useToast';
import { teamService } from '@/services/teamService';
import type { PlayerSearchResult, TeamDetail } from '@/types';

interface InvitePlayerModalProps {
  teamId: string;
  teamName: string;
  onInvited: (team: TeamDetail) => void;
  onClose: () => void;
}

const statusText: Record<PlayerSearchResult['status'], string> = { available: '', member: 'On your team', invited: 'Invited', requested: 'Asked to join' };

export function InvitePlayerModal({ teamId, teamName, onInvited, onClose }: InvitePlayerModalProps) {
  const { user } = useAuth();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 250);
  const [results, setResults] = useState<{ key: string; list: PlayerSearchResult[] } | null>(null);
  const [searchError, setSearchError] = useState(false);
  const [inviting, setInviting] = useState<string | null>(null);

  useEffect(() => {
    if (!user || debounced.trim().length < 2) return;
    let active = true;
    teamService
      .searchPlayers(user, teamId, debounced)
      .then((list) => {
        if (!active) return;
        setResults({ key: debounced, list });
        setSearchError(false);
      })
      .catch(() => active && setSearchError(true));
    return () => {
      active = false;
    };
  }, [user, teamId, debounced]);

  const tooShort = debounced.trim().length < 2;
  const current = !tooShort && results?.key === debounced ? results.list : null;

  async function invite(player: PlayerSearchResult) {
    if (!user) return;
    setInviting(player.playerId);
    try {
      const team = await teamService.invite(user, teamId, player.playerId);
      toast({ title: 'Invitation sent', description: `${player.name} has been invited to ${teamName}.`, tone: 'success' });
      onInvited(team);
      setResults((prev) => (prev ? { ...prev, list: prev.list.map((p) => (p.playerId === player.playerId ? { ...p, status: 'invited' } : p)) } : prev));
    } catch (err) {
      toast({ title: 'We couldn’t send that invitation', description: err instanceof Error ? err.message : 'Please try again.', tone: 'error' });
    } finally {
      setInviting(null);
    }
  }

  return (
    <Modal open onClose={onClose} title="Invite players" description={`Add people to ${teamName}. They’ll get a notification and can accept or decline.`}>
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name, or enter their email…"
          aria-label="Search players"
          autoFocus
          className="h-10 w-full rounded-lg border border-border bg-surface-raised pl-9 pr-3 text-sm text-text outline-none placeholder:text-text-faint focus:border-brand focus:ring-4 focus:ring-brand/15"
        />
      </div>

      <div className="mt-4 min-h-[8rem]" aria-live="polite">
        {searchError ? (
          <p role="alert" className="text-sm text-danger">
            We couldn’t search right now. Please try again.
          </p>
        ) : tooShort ? (
          <p className="py-6 text-center text-sm text-text-muted">Type at least two letters to search.</p>
        ) : !current ? (
          <p className="py-6 text-center text-sm text-text-muted">Searching…</p>
        ) : current.length === 0 ? (
          <p className="py-6 text-center text-sm text-text-muted">No players found for “{debounced}”.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border" aria-label="Search results">
            {current.map((p) => (
              <li key={p.playerId} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate text-sm text-text">{p.name}</span>
                  {p.hint && <span className="block truncate text-xs text-text-faint">{p.hint}</span>}
                </span>
                {p.status === 'available' ? (
                  <Button size="sm" disabled={inviting === p.playerId} onClick={() => invite(p)} aria-label={`Invite ${p.name}${p.hint ? ` (${p.hint})` : ''}`}>
                    Invite
                  </Button>
                ) : (
                  <span className="text-xs text-text-faint">{statusText[p.status]}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
