import type { AssistantLanguage, AssistantMessage, AssistantTopic } from '@/types';

/**
 * A visitor's chat with the assistant lives in this browser tab only (the server stores nothing for visitors).
 * It is dropped whenever someone signs in or out, so the next person using the tab never sees it.
 */
const GUEST_KEY = 'matchify_assistant_guest';
const KEEP = 40;

export interface GuestChat {
  messages: AssistantMessage[];
  language: AssistantLanguage | null;
  topic: AssistantTopic | null;
}

export const guestChatStore = {
  load(): GuestChat {
    try {
      const raw = sessionStorage.getItem(GUEST_KEY);
      if (raw) {
        const s = JSON.parse(raw) as Partial<GuestChat>;
        if (Array.isArray(s.messages)) return { messages: s.messages.slice(-KEEP), language: s.language ?? null, topic: s.topic ?? null };
      }
    } catch {
      // A damaged entry just starts a new chat.
    }
    return { messages: [], language: null, topic: null };
  },

  save(s: GuestChat): void {
    try {
      sessionStorage.setItem(GUEST_KEY, JSON.stringify({ ...s, messages: s.messages.slice(-KEEP) }));
    } catch {
      // Storage full or blocked: the chat still works for this page view.
    }
  },

  clear(): void {
    try {
      sessionStorage.removeItem(GUEST_KEY);
    } catch {
      // Storage blocked: nothing was kept.
    }
  },
};
