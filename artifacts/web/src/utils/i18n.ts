// The texts of the pages: artifacts/lang/*.yaml, brought together by build.mjs. The code holds keys. StudioAppBody chooses the language. The same as in srf-viz
let tables: Record<string, Record<string, string>> = { en: {} };  // language → key → text
try {
  tables = await (await fetch('/lang.json')).json();
} catch (error) {
  console.warn('no texts', error);
}
export type Lang = string;  // the name of the file: en, ko
export const languages: Lang[] = Object.keys(tables);
export let language: Lang = 'en';
export const setLanguage = (to: Lang) => { language = to; };

/** the text in one language, with the values put in one after the other. %2$s = the second value */
export function textIn(lang: Lang, key: string, ...values: unknown[]): string {
  const own = tables[lang]?.[key] ?? key;
  if (!values.length) return own;
  let next = 0;
  return own.replace(/%(?:(\d+)\$)?([sd%])/g, (_all, index: string | undefined, kind: string) => (kind === '%' ? '%' : String(values[index ? Number(index) - 1 : next++])));
}
/** the text in the language of the page */
export const tr = (key: string, ...values: unknown[]) => textIn(language, key, ...values);
