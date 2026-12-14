import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Switch } from '@/components/ui/Switch';
import { Select } from '@/components/ui/Select';
import { MATCH_WEIGHTS, matchFit, noShowChance, RELIABILITY_LEVELS, trainingLoad } from '@/utils/aiExplain';
import type { LoadLevel, Reliability, SkillGap } from '@/utils/aiExplain';

function Slider({ label, value, min = 0, max, unit = '', onChange }: { label: string; value: number; min?: number; max: number; unit?: string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm text-text">
          {label}
        </label>
        <output htmlFor={id} className="text-sm font-semibold tabular-nums text-text">
          {value}
          {unit}
        </output>
      </div>
      <input id={id} type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-6 w-full cursor-pointer accent-[var(--color-brand)]" />
    </div>
  );
}

function Frame({ intro, controls, result, note }: { intro: string; controls: ReactNode; result: ReactNode; note: string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface-raised p-4 sm:p-5">
      <p className="text-sm text-text-muted">{intro}</p>
      <div className="mt-4 grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-4">{controls}</div>
        <div aria-live="polite">{result}</div>
      </div>
      <p className="mt-4 border-t border-border pt-3 text-xs text-text-muted">{note}</p>
    </div>
  );
}

const points = (n: number) => String(Math.round(n * 10) / 10);

export function MatchFitCalculator() {
  const [skillGap, setSkillGap] = useState<SkillGap>(0);
  const [distanceKm, setDistance] = useState(4);
  const [usualTime, setUsualTime] = useState(true);
  const [reliability, setReliability] = useState<Reliability>('Good');
  const fit = matchFit({ skillGap, distanceKm, usualTime, reliability });
  const rows = [
    ['Skill level', fit.points.skill, MATCH_WEIGHTS.skill * 100],
    ['Distance', fit.points.distance, MATCH_WEIGHTS.distance * 100],
    ['Usual time', fit.points.time, MATCH_WEIGHTS.time * 100],
    ['Reliability', fit.points.reliability, MATCH_WEIGHTS.reliability * 100],
  ] as const;
  return (
    <Frame
      intro="Change a player and see how well they fit a match."
      controls={
        <>
          <Select label="Their level" value={skillGap} onChange={(e) => setSkillGap(Number(e.target.value) as SkillGap)}>
            <option value={0}>The level the match asks for</option>
            <option value={1}>One level apart</option>
            <option value={2}>Two levels apart</option>
          </Select>
          <Slider label="Distance from the venue" value={distanceKm} max={20} unit=" km" onChange={setDistance} />
          <Switch checked={usualTime} onChange={setUsualTime} label="Usually plays at this day and time" />
          <Select label="Reliability" value={reliability} onChange={(e) => setReliability(e.target.value as Reliability)}>
            {RELIABILITY_LEVELS.map((r) => (
              <option key={r} value={r}>
                {r === 'New' ? 'New player, no record yet' : r}
              </option>
            ))}
          </Select>
        </>
      }
      result={
        <>
          <p className="font-display text-4xl font-bold tabular-nums text-text">{fit.total}% fit</p>
          <ul className="mt-4 flex flex-col gap-3">
            {rows.map(([label, got, most]) => (
              <li key={label}>
                <p className="flex justify-between text-xs text-text-muted">
                  <span>{label}</span>
                  <span className="tabular-nums">
                    {points(got)} of {most}
                  </span>
                </p>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-border" aria-hidden="true">
                  <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${(got / most) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </>
      }
      note="Within 5 km counts in full, up to 10 km counts half, and further counts nothing. Players who are busy at that time aren’t suggested at all."
    />
  );
}

const loadText: Record<LoadLevel, string> = {
  Low: 'Nothing to worry about, so nothing is shown.',
  Moderate: 'A short tip to warm up properly and drink water.',
  High: 'A notification suggesting a rest day.',
  Critical: 'Rest advice you must tick before booking. You can still book.',
};
const loadTone: Record<LoadLevel, string> = { Low: 'bg-brand', Moderate: 'bg-info', High: 'bg-warning', Critical: 'bg-danger' };

export function TrainingLoadCalculator() {
  const [sessions, setSessions] = useState(5);
  const [mostInOneDay, setMost] = useState(1);
  const [intense, setIntense] = useState(true);
  const [over35, setOver35] = useState(false);
  const load = trainingLoad({ sessions, mostInOneDay, intense, over35 });
  return (
    <Frame
      intro="Change a week of games and see the training load."
      controls={
        <>
          <Slider label="Sessions in 7 days" value={sessions} max={14} onChange={setSessions} />
          <Slider label="Most in one day" value={mostInOneDay} min={1} max={5} onChange={setMost} />
          <Switch checked={intense} onChange={setIntense} label="High-intensity sport" description="Such as futsal, padel or basketball" />
          <Switch checked={over35} onChange={setOver35} label="Over 35" description="Only if you gave your date of birth" />
        </>
      }
      result={
        <>
          <p className="font-display text-4xl font-bold tabular-nums text-text">{load.score} of 100</p>
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-border" aria-hidden="true">
            <div className={['h-full rounded-full transition-[width,background-color] duration-500', loadTone[load.level]].join(' ')} style={{ width: `${load.score}%` }} />
          </div>
          <p className="mt-3 text-sm font-semibold text-text">{load.level}</p>
          <p className="mt-1 text-sm text-text-muted">{loadText[load.level]}</p>
        </>
      }
      note="The real check also counts games close together, less than 12 hours’ rest and sessions over 3 hours. It counts how often you play; it isn’t medical advice."
    />
  );
}

export function NoShowCalculator() {
  const [attended, setAttended] = useState(6);
  const [missed, setMissed] = useState(2);
  const [paidAhead, setPaid] = useState(false);
  const [lastMinute, setLast] = useState(false);
  const chance = noShowChance({ attended, missed, paidAhead, lastMinute });
  return (
    <Frame
      intro="Change a booking and see the estimated chance of a no-show."
      controls={
        <>
          <Slider label="Sessions they came to" value={attended} max={20} onChange={setAttended} />
          <Slider label="Sessions they missed" value={missed} max={10} onChange={setMissed} />
          <Switch checked={paidAhead} onChange={setPaid} label="Paid in advance" />
          <Switch checked={lastMinute} onChange={setLast} label="Booked in the last 3 hours" />
        </>
      }
      result={
        chance === null ? (
          <>
            <p className="font-display text-4xl font-bold text-text">Unknown</p>
            <p className="mt-2 text-sm text-text-muted">No record yet, so Matchify doesn’t guess. Being new is never counted against anyone.</p>
          </>
        ) : (
          <>
            <p className="font-display text-4xl font-bold tabular-nums text-text">{chance}%</p>
            <div className="mt-3 h-3 overflow-hidden rounded-full bg-border" aria-hidden="true">
              <div className={['h-full rounded-full transition-[width,background-color] duration-500', chance >= 60 ? 'bg-danger' : chance >= 50 ? 'bg-warning' : 'bg-brand'].join(' ')} style={{ width: `${chance}%` }} />
            </div>
            <p className="mt-3 text-sm text-text-muted">
              {chance >= 60 ? 'The player gets a reminder 2 hours before, and the venue is told.' : chance >= 50 ? 'The player gets a reminder 2 hours before.' : 'Nothing happens: they’re likely to turn up.'}
            </p>
          </>
        )
      }
      note="This is the backup estimate, used when the trained model isn’t available. The model looks at 12 things about the booking and the player’s earlier sessions. An admin can change the 50% and 60% marks."
    />
  );
}
