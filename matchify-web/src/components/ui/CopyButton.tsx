import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** Copies `value` to the clipboard and confirms with a short "Copied" state. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable (e.g. insecure context): nothing useful to do */
    }
  }

  return (
    <button onClick={copy} className="inline-flex items-center gap-1.5 text-text-muted hover:text-text" aria-label={`Copy ${label} ${value}`}>
      {copied ? <Check size={14} className="text-brand" /> : <Copy size={14} />}
      <span className="text-xs">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
