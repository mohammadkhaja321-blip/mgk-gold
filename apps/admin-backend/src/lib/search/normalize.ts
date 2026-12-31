/**
 * Multilingual search normalization for MGK Gold Covering.
 * Preserves English, Telugu (\u0C00-\u0C7F), and Devanagari/Hindi (\u0900-\u097F) scripts.
 * Never strips non-Latin Unicode letters!
 */
export function normalizeSearchText(input: string): string {
  return String(input || "")
    .normalize("NFC")
    .toLowerCase()
    // Replace punctuation/symbols while preserving Latin, digits, Telugu, Devanagari & combining marks
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeSearchQuery(input: string): string[] {
  const norm = normalizeSearchText(input);
  if (!norm) return [];
  return norm.split(" ").filter((t) => t.length > 0).slice(0, 8);
}

/**
 * Built-in safe starter Romanized/script jewellery variants used alongside
 * admin-managed DB synonyms & per-product aliases.
 */
export const DEFAULT_JEWELLERY_SYNONYMS: string[][] = [
  ["jhumka", "jhumki", "jhumke", "jumka", "jumki", "jhinka", "జుంకాలు", "జుంకా", "झुमका", "झुमके"],
  ["bangle", "bangles", "kangan", "chudi", "kada", "gajulu", "గాజులు", "चूड़ी", "कंगन"],
  ["necklace", "haar", "haram", "kasu", "kasumalai", "హారం", "हार", "नेकलेस"],
  ["earring", "earrings", "ear tops", "ear studs", "kammalu", "కమ్మలు", "इयररिंग"],
  ["vaddanam", "oddiyanam", "waist belt", "kamarbandh", "వడ్డాణం", "कमरबंद"],
  ["bridal", "wedding", "pelli", "shaadi", "dulhan", "పెళ్లి", "शादी"],
  ["ring", "rings", "ungaram", "angoothi", "ఉంగరం", "अंगूठी"],
  ["chain", "chains", "gundla mala", "గొలుసు", "चेन"],
];

/**
 * Safe typo/transliteration variation generator for Latin tokens only.
 * Leaves Telugu/Devanagari tokens intact so script matches stay exact and accurate.
 */
export function expandLatinVariants(token: string): string[] {
  const norm = normalizeSearchText(token);
  if (!norm) return [];
  const out = new Set<string>([norm]);

  // Only generate Latin transliteration tweaks for ASCII-letter words
  if (/^[a-z0-9]+$/.test(norm)) {
    if (norm.startsWith("jh")) out.add("j" + norm.slice(2));
    else if (norm.startsWith("j")) out.add("jh" + norm.slice(1));
    if (norm.endsWith("lu") && norm.length > 4) out.add(norm.slice(0, -2));
    if (norm.endsWith("s") && norm.length > 3) out.add(norm.slice(0, -1));
    if (norm.endsWith("ki") && norm.length > 3) {
      out.add(norm.slice(0, -1) + "a");
      out.add(norm.slice(0, -1) + "e");
    }
    if (norm.endsWith("ke") && norm.length > 3) {
      out.add(norm.slice(0, -1) + "a");
      out.add(norm.slice(0, -1) + "i");
    }
    if (norm.endsWith("ka") && norm.length > 3) {
      out.add(norm.slice(0, -1) + "i");
      out.add(norm.slice(0, -1) + "e");
    }
    // Collapse repeated characters (e.g. jhumkaa -> jhumka)
    out.add(norm.replace(/(.)\1+/g, "$1"));
  }
  return [...out].filter((v) => v.length > 0).slice(0, 12);
}

/** Expand a normalized query token using active synonym groups (DB + defaults). */
export function expandTokenWithSynonyms(
  token: string,
  synonymGroups: string[][]
): string[] {
  const norm = normalizeSearchText(token);
  if (!norm) return [];
  const set = new Set<string>(expandLatinVariants(norm));

  for (const group of synonymGroups) {
    const normGroup = group.map(normalizeSearchText).filter(Boolean);
    const hit = normGroup.some((term) => term === norm || set.has(term));
    if (hit) {
      for (const term of normGroup) set.add(term);
    }
  }
  return [...set].slice(0, 20);
}
