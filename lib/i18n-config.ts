// Shared i18n configuration that can be used on both client and server

export const locales = ["en", "ru"] as const;
export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "en";

export function isValidLocale(locale: unknown): locale is Locale {
  return locales.includes(locale as Locale);
}

/** The supported locale an Accept-Language header weights highest ("de, ru;q=0.9, en;q=0.5" is ru), else the default. */
export function matchLocale(acceptLanguage: string | null): Locale {
  return (acceptLanguage ?? "")
    .split(",")
    .map((part) => {
      const [tag, weight = "q=1"] = part.split(";").map((s) => s.trim());
      return { lang: tag.slice(0, 2).toLowerCase(), q: Number(weight.replace("q=", "")) || 0 };
    })
    .filter((p) => p.q > 0)
    .sort((a, b) => b.q - a.q) // stable: equal weights keep the header's order
    .map((p) => p.lang)
    .find(isValidLocale) ?? defaultLocale;
}

// Translation files: dictionaries/<locale>/<namespace>.json
export const namespaces = ["common", "auth", "gifts", "lists", "profile", "emails", "errors"] as const;
export type Namespace = (typeof namespaces)[number];

// Translation JSON, read at arbitrary depth as t.a?.b || 'fallback'. A precise type would make every
// lookup a string-or-object union that JSX can't render, so this stays loose on purpose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Dictionary = Record<string, any>;
