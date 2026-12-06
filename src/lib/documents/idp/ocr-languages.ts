export const LOCAL_OCR_LANGUAGES = [
  { code: "eng", label: "English" },
  { code: "deu", label: "German" },
  { code: "fra", label: "French" },
  { code: "spa", label: "Spanish" },
  { code: "por", label: "Portuguese" },
  { code: "ita", label: "Italian" },
  { code: "nld", label: "Dutch" },
] as const;

export type LocalOcrLanguage = (typeof LOCAL_OCR_LANGUAGES)[number]["code"];

const supported = new Set<string>(LOCAL_OCR_LANGUAGES.map(({ code }) => code));

/** Keep English accounting labels available while adding one selected document language. */
export function resolveTesseractLanguages(languageHints: readonly string[] = []): string {
  const selected = languageHints.find((language) => supported.has(language));
  if (!selected || selected === "eng") return "eng";
  return `eng+${selected}`;
}

export function localTesseractEngineId(languages: string): string {
  return `streakbooks-local-tesseract-${languages.replaceAll("+", "-")}`;
}
