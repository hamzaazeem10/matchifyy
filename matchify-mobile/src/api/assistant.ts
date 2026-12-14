import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from './client';

/* The chat assistant (the website's chat bubble), for signed-in people. Same API, same answers. */

export type HandoffCategory = 'booking' | 'payment' | 'account' | 'owner' | 'player' | 'technical' | 'safety' | 'other';
export type AssistantLanguage = 'en' | 'ur' | 'ur-roman';

export interface AssistantAction {
  label: string;
  path?: string;
  say?: string;
  handoff?: { category: HandoffCategory; priority: string; details?: string; escalate?: boolean };
}

export interface AssistantMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  actions?: AssistantAction[];
  route?: string;
  createdAt: string;
}

export interface Conversation {
  conversationId: string | null;
  messages: AssistantMessage[];
  /** Kept on the phone from the last reply, so Urdu is laid out right to left. */
  language?: AssistantLanguage;
}

export interface TicketResult {
  id: string;
  category: HandoffCategory;
  priority: string;
  escalated: boolean;
}

const KEY = ['assistant', 'conversation'];

/** The reply language chosen on the Assistant screen: 'auto' (default) follows each message, as before. */
export type LanguagePref = 'auto' | AssistantLanguage;
export const LANGUAGE_OPTIONS: { value: LanguagePref; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'en', label: 'English' },
  { value: 'ur', label: 'اردو' },
  { value: 'ur-roman', label: 'Roman Urdu' },
];
const LANGUAGE_KEY = 'matchify.assistant.language';
const isPref = (v: unknown): v is LanguagePref => v === 'auto' || v === 'en' || v === 'ur' || v === 'ur-roman';

/** The saved reply language and a setter that keeps it on the phone. */
export function useLanguagePref(): [LanguagePref, (next: LanguagePref) => void] {
  const [pref, setPref] = useState<LanguagePref>('auto');
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(LANGUAGE_KEY)
      .then((v) => active && isPref(v) && setPref(v))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const set = (next: LanguagePref) => {
    setPref(next);
    (next === 'auto' ? AsyncStorage.removeItem(LANGUAGE_KEY) : AsyncStorage.setItem(LANGUAGE_KEY, next)).catch(() => undefined);
  };
  return [pref, set];
}

export const useConversation = () => useQuery({ queryKey: KEY, queryFn: ({ signal }) => api.get<Conversation>('/assistant/conversation', { signal }), staleTime: 0 });

export function useAsk() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ message, conversationId, language }: { message: string; conversationId: string | null; language?: LanguagePref }) =>
      api.post<{ conversationId: string; messages: AssistantMessage[]; language?: AssistantLanguage }>('/assistant/messages', {
        message,
        conversationId: conversationId ?? undefined,
        ...(language && language !== 'auto' ? { preferredLanguage: language } : {}),
      }),
    onSuccess: (reply) =>
      client.setQueryData<Conversation>(KEY, (old) => {
        const known = new Set((old?.messages ?? []).map((m) => m.id));
        return { conversationId: reply.conversationId, language: reply.language, messages: [...(old?.messages ?? []), ...reply.messages.filter((m) => !known.has(m.id))] };
      }),
  });
}

export function useHandoff() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, category, details, escalate }: { conversationId: string; category: HandoffCategory; details?: string; escalate?: boolean }) =>
      api.post<TicketResult>(escalate ? '/assistant/escalate' : '/assistant/handoff', { conversationId, category, details: details || undefined }),
    onSettled: () => void client.invalidateQueries({ queryKey: KEY }),
  });
}

export function useClearConversation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete('/assistant/conversation'),
    onSuccess: () => client.setQueryData<Conversation>(KEY, { conversationId: null, messages: [] }),
  });
}

/** The website path an answer links to, as a screen in the app; null when the app has no such screen. */
export function appRoute(path: string): string | null {
  const [p] = path.split('?');
  const venue = /^\/discover\/([^/]+)$/.exec(p!);
  if (venue) return `/facility/${venue[1]}`;
  const same = ['/discover', '/wallet', '/matches', '/schedule', '/payments', '/tournaments', '/teams', '/staff', '/rivals', '/pricing', '/settings/profile', '/bookings', '/notifications'];
  if (same.includes(p!)) return p!;
  const map: Record<string, string> = { '/my-bookings': '/bookings', '/analytics': '/insights', '/reports': '/insights', '/facilities': '/venues' };
  return map[p!] ?? null;
}
