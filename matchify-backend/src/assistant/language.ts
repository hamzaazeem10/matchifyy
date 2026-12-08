/*
 * English, Urdu (Urdu script) and Roman Urdu (Urdu typed in English letters). The reply follows the user's language,
 * and a conversation keeps its language until the user clearly switches: a short "ok" or "futsal?" doesn't flip an
 * Urdu conversation to English.
 */

export type Lang = 'en' | 'ur' | 'ur-roman';

const URDU_SCRIPT = /[؀-ۿ]/;

// Common Roman Urdu words. Words that are also English ("main", "to", "me", "hi", "he") are left out on purpose.
const ROMAN = new Set([
  'kya', 'kia', 'hai', 'hain', 'hy', 'hun', 'hoon', 'mujhe', 'mujhay', 'mera', 'meri', 'mere', 'humein', 'hamari', 'hamara',
  'kaise', 'kaisay', 'kese', 'kesay', 'kahan', 'kab', 'kyun', 'kyon', 'kyu', 'nahi', 'nahin', 'nai', 'karna', 'karni',
  'karo', 'kar', 'karein', 'krna', 'krni', 'kro', 'chahiye', 'chahta', 'chahti', 'kitna', 'kitni', 'kitne', 'aap', 'ap',
  'batao', 'bataen', 'batayein', 'bata', 'paise', 'paisay', 'kal', 'aaj', 'acha', 'achha', 'koi', 'milega', 'milenge',
  'shukriya', 'bohat', 'bahut', 'zyada', 'ziada', 'wapas', 'dobara', 'sakta', 'sakti', 'sakte', 'hoga', 'hogi', 'hota',
  'hoti', 'hotay', 'raha', 'rahi', 'rahe', 'gaya', 'gayi', 'gaye', 'tha', 'thi', 'ka', 'ki', 'ko', 'se', 'bhi', 'abhi',
  'yeh', 'ye', 'woh', 'wo', 'kaun', 'kon', 'kis', 'kesa', 'kaisa', 'hua', 'hui', 'dikhao', 'dikha', 'theek', 'thik',
  'haan', 'jee', 'bhai', 'yaar', 'lagte', 'lagta', 'ghante', 'baje', 'kyunke', 'lekin', 'magar', 'phir', 'pehle',
  'baad', 'zaroor', 'bilkul', 'masla', 'samajh', 'samjha', 'liye', 'wala', 'wali', 'walon',
]);

// Words that mark a message as English (used to decide whether the user really switched to English).
const ENGLISH = new Set([
  'the', 'is', 'are', 'what', 'how', 'my', 'can', 'do', 'does', 'i', 'you', 'a', 'an', 'of', 'for', 'why', 'when',
  'where', 'please', 'which', 'will', 'with', 'it', 'this', 'that', 'there', 'should', 'would', 'could', 'need', 'want',
  'have', 'has', 'was', 'were', 'tell', 'explain', 'show', 'me', 'about', 'and', 'or', 'not', 'many', 'much',
]);

const words = (text: string) => text.toLowerCase().match(/[a-z']+/g) ?? [];

export function detectLanguage(text: string): Lang {
  if (URDU_SCRIPT.test(text)) return 'ur';
  const w = words(text);
  const hits = w.filter((x) => ROMAN.has(x)).length;
  return hits >= 1 && hits / Math.max(w.length, 1) >= 0.15 ? 'ur-roman' : 'en';
}

/** The language to answer in, given the conversation's language so far. */
export function conversationLanguage(previous: Lang | null | undefined, text: string): Lang {
  const detected = detectLanguage(text);
  if (detected !== 'en' || !previous || previous === 'en') return detected;
  // An Urdu conversation only switches to English on a clearly English sentence.
  const w = words(text);
  const english = w.filter((x) => ENGLISH.has(x)).length;
  return w.length >= 3 && english >= 2 ? 'en' : previous;
}

export function isLang(v: unknown): v is Lang {
  return v === 'en' || v === 'ur' || v === 'ur-roman';
}
