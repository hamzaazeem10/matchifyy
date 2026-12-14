import { MessageCircle } from 'lucide-react';
import { openAssistant } from '@/services/assistantPrefs';

/**
 * A contextual help prompt (proposal, chatbot: "contextual help prompts on booking and payment screens"): one line
 * that opens the assistant with a relevant question filled in. It only opens the chat; nothing else on the page changes.
 */
export function AskAssistant({ question, children }: { question: string; children: string }) {
  return (
    <button
      type="button"
      onClick={() => openAssistant(question)}
      className="inline-flex items-center gap-1.5 self-start rounded-md text-xs font-medium text-brand hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      <MessageCircle size={13} aria-hidden="true" />
      {children}
    </button>
  );
}
