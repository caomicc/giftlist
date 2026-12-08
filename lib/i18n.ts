import "server-only";
import { namespaces, type Locale, type Namespace, type Dictionary } from "./i18n-config";

/** One translation file, loaded server-side so it stays out of the client bundle. */
export async function getDictionary(locale: Locale, namespace: Namespace): Promise<Dictionary> {
  return (await import(`@/dictionaries/${locale}/${namespace}.json`)).default;
}

/** Every namespace for a locale (the layout hands them all to the client). */
export async function getAllDictionaries(locale: Locale) {
  const dictionaries = await Promise.all(namespaces.map(async (ns) => [ns, await getDictionary(locale, ns)] as const));
  return Object.fromEntries(dictionaries) as Record<Namespace, Dictionary>;
}
