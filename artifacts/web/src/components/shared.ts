import { languages, textIn, type Lang } from '../utils/i18n.ts';
import { el } from '../utils/el.ts';

/** a text in every language, GlobalStyle shows one of them. Values: numbers and our own HTML only, a name goes through tText */
export const t = (key: string, ...values: (number | string)[]) => languages.map((lang) => `<span lang="${lang}">${textIn(lang, key, ...values)}</span>`).join('');

/** the same with names in it that come from outside: as text, never as HTML */
export const tText = (key: string, ...values: unknown[]) => inEach((lang) => textIn(lang, key, ...values));
export const inEach = (say: (lang: Lang) => string): Node[] => languages.map((lang) => el('span', { lang, textContent: say(lang) }));

/** a text of outside, or one of ours in every language */
export type Said = string | Node[];
export const show = (node: Element, said: Said) => node.replaceChildren(...[said].flat());

/** What CSS cannot switch, by selector. For the methods that hear LANG_CHANGED */
export const put = (host: Element, property: 'title' | 'placeholder' | 'ariaLabel' | 'alt' | 'textContent', texts: Record<string, string>) => {
  for (const [selector, text] of Object.entries(texts)) (host.querySelector(selector) as unknown as Record<string, string>)[property] = text;
};
