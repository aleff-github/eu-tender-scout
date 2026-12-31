import { asRecord, asString, asStringArray, uniqueStrings } from "./values";

const TWO_TO_THREE_LANGUAGE: Record<string, string> = {
  bg: "bul",
  cs: "ces",
  da: "dan",
  de: "deu",
  el: "ell",
  en: "eng",
  es: "spa",
  et: "est",
  fi: "fin",
  fr: "fra",
  ga: "gle",
  hr: "hrv",
  hu: "hun",
  it: "ita",
  lt: "lit",
  lv: "lav",
  mt: "mlt",
  nl: "nld",
  pl: "pol",
  pt: "por",
  ro: "ron",
  sk: "slk",
  sl: "slv",
  sv: "swe"
};

const THREE_TO_TWO_LANGUAGE = Object.fromEntries(
  Object.entries(TWO_TO_THREE_LANGUAGE).map(([two, three]) => [three, two])
);

function normalizeLanguage(language: string): string {
  return language.trim().toLowerCase() || "en";
}

function languageKeys(preferredLanguage: string): string[] {
  const clean = normalizeLanguage(preferredLanguage);
  const three = TWO_TO_THREE_LANGUAGE[clean] ?? clean;

  return uniqueStrings([three, clean, "eng", "en", "ita", "it"]);
}

export function linkLanguage(preferredLanguage: string): string {
  const clean = normalizeLanguage(preferredLanguage);
  if (/^[a-z]{2}$/.test(clean)) return clean;
  return THREE_TO_TWO_LANGUAGE[clean] ?? "en";
}

export function localizedText(
  value: unknown,
  preferredLanguage: string
): string | null {
  const direct = asString(value);
  if (direct) return direct;

  const record = asRecord(value);
  if (!record) return null;

  for (const key of languageKeys(preferredLanguage)) {
    const values = asStringArray(record[key]);
    if (values.length > 0) return values[0];
  }

  for (const candidate of Object.values(record)) {
    const values = asStringArray(candidate);
    if (values.length > 0) return values[0];
  }

  return null;
}
