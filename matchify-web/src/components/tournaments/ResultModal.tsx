import { useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import type { BracketMatch } from '@/types';

interface ResultModalProps {
  match: BracketMatch;
  roundName: string;
  onSubmit: (scoreA: number, scoreB: number) => Promise<void>;
  onClose: () => void;
  /** League games can end level; knockout games can't. */
  allowDraw?: boolean;
}

/** Mounted only while open. A knockout result is final, so the form says so and rejects a draw. */
export function ResultModal({ match, roundName, onSubmit, onClose, allowDraw = false }: ResultModalProps) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // A result can't be changed, so a valid score is shown back once before it's saved.
  const [checking, setChecking] = useState(false);
  const nameA = match.a?.teamName ?? 'Team A';
  const nameB = match.b?.teamName ?? 'Team B';

  function submit(e: FormEvent) {
    e.preventDefault();
    const [sa, sb] = [Number(a), Number(b)];
    if (a.trim() === '' || b.trim() === '') return setError('Enter a score for both teams.');
    if (![sa, sb].every((s) => Number.isInteger(s) && s >= 0 && s <= 99)) return setError('Scores must be whole numbers from 0 to 99.');
    if (sa === sb && !allowDraw) return setError('A knockout game needs a winner. Enter a score where one team is ahead.');
    setError(null);
    setChecking(true);
  }

  async function save() {
    const [sa, sb] = [Number(a), Number(b)];
    setSaving(true);
    setError(null);
    try {
      await onSubmit(sa, sb);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setSaving(false);
      setChecking(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => !saving && onClose()}
      title="Enter the result"
      description={`${roundName}: ${nameA} v ${nameB}. Results are final, and both teams will be told.`}
      footer={
        <>
          <Button variant="secondary" onClick={() => (checking ? setChecking(false) : onClose())} disabled={saving}>
            {checking ? 'Change the score' : 'Cancel'}
          </Button>
          {checking ? (
            <Button key="confirm" onClick={() => void save()} disabled={saving} autoFocus>
              {saving ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Saving…
                </>
              ) : (
                'Yes, save it'
              )}
            </Button>
          ) : (
            <Button key="save" type="submit" form="result-form">
              Save result
            </Button>
          )}
        </>
      }
    >
      {checking && (
        <div className="animate-fade-up text-center" role="status">
          <p className="text-sm text-text-muted">Is this right? It can’t be changed after you save it.</p>
          <p className="mt-3 font-display text-2xl font-bold text-text">
            {nameA} {Number(a)}–{Number(b)} {nameB}
          </p>
          <p className="mt-2 text-sm text-text">{Number(a) === Number(b) ? 'A draw' : `${Number(a) > Number(b) ? nameA : nameB} win`}</p>
        </div>
      )}
      <form hidden={checking} id="result-form" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-4">
          <Input label={nameA} type="number" inputMode="numeric" min={0} max={99} value={a} onChange={(e) => { setA(e.target.value); setError(null); }} />
          <Input label={nameB} type="number" inputMode="numeric" min={0} max={99} value={b} onChange={(e) => { setB(e.target.value); setError(null); }} />
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
