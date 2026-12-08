import { getPasswordStrength } from '@/utils/validation';

const colors = ['bg-border', 'bg-danger', 'bg-warning', 'bg-info', 'bg-brand'];

export function PasswordStrengthMeter({ password }: { password: string }) {
  if (!password) return null;
  const strength = getPasswordStrength(password);
  return (
    <div className="mt-2" aria-live="polite">
      <div className="flex gap-1">
        {[1, 2, 3, 4].map((bar) => (
          <span key={bar} className={['h-1 flex-1 rounded-full', bar <= strength.score ? colors[strength.score] : 'bg-border'].join(' ')} />
        ))}
      </div>
      <p className="mt-1 text-xs text-text-muted">Password strength: {strength.label}</p>
    </div>
  );
}
