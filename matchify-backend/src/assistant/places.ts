/*
 * How Pakistani city names are written: English, Roman Urdu spellings and Urdu script. This is a list of SPELLINGS, not
 * of where Matchify operates: which cities have approved venues always comes from the database (retrieval.catalogue),
 * and the launch plan from the verified knowledge text (knowledgeBase.LAUNCH_MARKET).
 *
 * Used by the planner (live.ts) to understand "Lahore mein", "لاہور میں" or "pindi", and by the grounding check
 * (prompt.ts) to spot a city in a model reply however it is written. Cities that are in the database but not listed
 * here (a new city an owner registered) are matched by their database name, passed in as `extra`.
 */

/** Canonical name -> the ways people write it. Spaces in a spelling also match no space ("islam abad", "اسلامآباد"). */
export const CITY_SPELLINGS: Record<string, string[]> = {
  Islamabad: ['islamabad', 'islamabaad', 'islambad', 'islam abad', 'isb', 'اسلام آباد', 'اسلام اباد'],
  Rawalpindi: ['rawalpindi', 'rawalpindy', 'rawal pindi', 'raawalpindi', 'pindi', 'rwp', 'راولپنڈی', 'راول پنڈی', 'پنڈی'],
  Karachi: ['karachi', 'karanchi', 'krachi', 'karachee', 'khi', 'کراچی'],
  Lahore: ['lahore', 'lahor', 'lahour', 'lhr', 'لاہور', 'لاھور'],
  Faisalabad: ['faisalabad', 'faislabad', 'faisalabaad', 'lyallpur', 'fsd', 'فیصل آباد', 'فیصلآباد'],
  Multan: ['multan', 'multaan', 'ملتان'],
  Peshawar: ['peshawar', 'peshawer', 'pishawar', 'پشاور'],
  Quetta: ['quetta', 'queta', 'kuetta', 'کوئٹہ'],
  Sialkot: ['sialkot', 'syalkot', 'سیالکوٹ'],
  Hyderabad: ['hyderabad', 'haiderabad', 'حیدرآباد', 'حیدر آباد'],
  Gujranwala: ['gujranwala', 'gujranwalla', 'گوجرانوالہ'],
  Abbottabad: ['abbottabad', 'abbotabad', 'abtabad', 'ایبٹ آباد'],
  // Not مری in Urdu script: the same letters also write an everyday word.
  Murree: ['murree', 'muree'],
  Bahawalpur: ['bahawalpur', 'bahawalpure', 'بہاولپور'],
  Sargodha: ['sargodha', 'sargoda', 'سرگودھا'],
  Sukkur: ['sukkur', 'sakhar', 'سکھر'],
  Gujrat: ['gujrat', 'گجرات'],
};

/** One spelling of Urdu text: Arabic letter forms to Urdu ones, no diacritics or joiners, lower case. */
export function normalisePlaceText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[ً-ٰٟ‌‍]/g, '')
    .replace(/ك/g, 'ک')
    .replace(/[يى]/g, 'ی')
    .replace(/ة/g, 'ہ')
    .toLowerCase();
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pattern = (spelling: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${normalisePlaceText(spelling).split(/\s+/).map(escape).join('\\s*')}(?![\\p{L}\\p{N}])`, 'u');

const KNOWN: [string, RegExp[]][] = Object.entries(CITY_SPELLINGS).map(([city, spellings]) => [city, spellings.map(pattern)]);

/** The canonical names of the cities a text names, in any spelling above or by a database name given in `extra`. */
export function citiesIn(text: string, extra: readonly string[] = []): string[] {
  const t = normalisePlaceText(text);
  const found = new Set<string>();
  for (const [city, res] of KNOWN) if (res.some((re) => re.test(t))) found.add(city);
  for (const name of extra) {
    const clean = name.trim();
    if (clean.length < 3) continue;
    const known = Object.keys(CITY_SPELLINGS).find((k) => k.toLowerCase() === clean.toLowerCase());
    if (known) continue; // already matched above, in every spelling
    if (pattern(clean).test(t)) found.add(clean);
  }
  return [...found];
}

/** The canonical name for one spelling, or null ("pindi" -> "Rawalpindi", "لاہور" -> "Lahore"). */
export function canonicalCity(text: string): string | null {
  return citiesIn(text)[0] ?? null;
}
