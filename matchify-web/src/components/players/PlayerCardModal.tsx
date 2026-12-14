import { Star } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { CopyButton } from '@/components/ui/CopyButton';
import { Modal } from '@/components/ui/Modal';
import { sportImage } from '@/utils/sportImages';
import type { PlayerProfile } from '@/types';

/** A player's card: the profile at a glance, like a trading card, with a link to send to someone. */
export function PlayerCardModal({ profile: p, onClose }: { profile: PlayerProfile; onClose: () => void }) {
  const link = `${window.location.origin}/players/${p.id}`;
  const stats = [
    ['Matches', String(p.stats.matchesPlayed)],
    ['Attendance', p.stats.attendanceRate === null ? '–' : `${p.stats.attendanceRate}%`],
    ['Teams', String(p.stats.teamsCount)],
  ];
  return (
    <Modal open onClose={onClose} title="Player card" size="sm" footer={
      <>
        <span className="mr-auto text-sm text-text-muted">Share this profile</span>
        <CopyButton value={link} label="profile link" />
      </>
    }>
      <div className="card-flip relative mx-auto w-full max-w-[17rem] overflow-hidden rounded-3xl bg-[#2a1608] text-white shadow-2xl" data-testid="player-card">
        <img src={sportImage(p.skills[0]?.sportId)} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover opacity-40" />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/50 to-black/90" />
        <div aria-hidden="true" className="card-shine absolute inset-0" />
        <div className="relative flex flex-col items-center px-5 pb-5 pt-6 text-center">
          <Avatar name={p.name} src={p.photoUrl} size="xl" className="border-4 border-white/80 bg-[#5c3d28] text-white" />
          <p className="display mt-4 text-2xl text-white">{p.name}</p>
          {p.reviewSummary.average !== null && (
            <p className="mt-1.5 flex items-center gap-1 text-sm text-white">
              <Star size={14} className="fill-current text-[#ffc46b]" aria-hidden="true" /> {p.reviewSummary.average.toFixed(1)} from {p.reviewSummary.count} {p.reviewSummary.count === 1 ? 'review' : 'reviews'}
            </p>
          )}
          {p.skills.length > 0 && (
            <ul className="mt-3 flex flex-wrap justify-center gap-1.5" aria-label="Sports">
              {p.skills.map((s) => (
                <li key={s.sportId} className="rounded-full bg-black/60 px-2.5 py-1 text-xs text-white">
                  {s.sportName} · {s.level}
                </li>
              ))}
            </ul>
          )}
          <dl className="mt-4 grid w-full grid-cols-3 gap-2 border-t border-white/25 pt-4">
            {stats.map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse">
                <dt className="text-[11px] text-white/85">{label}</dt>
                <dd className="font-display text-xl font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 font-display text-sm font-bold uppercase tracking-[0.2em] text-white/90">Matchify</p>
        </div>
      </div>
    </Modal>
  );
}
