/**
 * The assistant's settings kept in this browser, and a way for any page to open the chat.
 *
 *   Reply language: "auto" (default) follows the language of each message, as before; English, Urdu or Roman Urdu
 *   always answers in that one (proposal: "English and Urdu, auto-detected from app settings").
 *   openAssistant(): the help prompts on the booking and payment screens open the chat with a question filled in.
 */
export type AssistantLanguagePref = 'auto' | 'en' | 'ur' | 'ur-roman';

const KEY = 'matchify.assistant.language';
export const OPEN_ASSISTANT_EVENT = 'matchify:open-assistant';

export const ASSISTANT_LANGUAGE_OPTIONS: { value: AssistantLanguagePref; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'en', label: 'English' },
  { value: 'ur', label: 'اردو' },
  { value: 'ur-roman', label: 'Roman Urdu' },
];

const isPref = (v: unknown): v is AssistantLanguagePref => v === 'auto' || v === 'en' || v === 'ur' || v === 'ur-roman';

export function getAssistantLanguage(): AssistantLanguagePref {
  try {
    const v = window.localStorage.getItem(KEY);
    return isPref(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function setAssistantLanguage(value: AssistantLanguagePref): void {
  try {
    if (value === 'auto') window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, value);
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for this page only.
  }
}

/** Opens the chat; `prompt` is put in the message box (not sent) so the user can edit it first. */
export function openAssistant(prompt?: string): void {
  window.dispatchEvent(new CustomEvent<{ prompt?: string }>(OPEN_ASSISTANT_EVENT, { detail: { prompt } }));
}
