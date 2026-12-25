import { elementDefine, SwcAppMixin, type SwcAppInterface } from '@dooboostore/simple-web-component';
import { languages, setLanguage, type Lang } from './utils/i18n.ts';
import { keep, kept } from './utils/storage.ts';

/** published by the app, elements hear it with @subscribeSwcAppMessageBehaviorConnectedDone(LANG_CHANGED) */
export const LANG_CHANGED = 'studio:lang-changed';

const LAST = 'data-studio.lang';

export const studioAppBodyTagName = 'swc-app-studio-body';

export interface StudioAppBody extends SwcAppInterface { chooseLanguage(): void; changeLang(lang: Lang): void }

export const defineStudioAppBody = async (w: Window) => {
  const existing = w.customElements.get(studioAppBodyTagName);
  if (existing) return existing;

  @elementDefine(studioAppBodyTagName, { window: w, extends: 'body' })
  class StudioAppBodyImpl extends SwcAppMixin(w.HTMLBodyElement) implements StudioAppBody {
    override onConnected(): void {}
    override onDisconnected(): void {}
    override onSwcAppConnected(): void {}

    /** ?lang=, else the one chosen last, else the language of the browser. index.ts calls it when there is a router and before any page */
    chooseLanguage(): void {
      const known = (name: string | null) => languages.find((lang) => lang === (name ?? '').split('-')[0].toLowerCase());
      this.applyLang(known(this.router!.getSearchParams().get('lang')) ?? known(kept(LAST)) ?? known(w.navigator.language) ?? 'en');
    }

    changeLang(lang: Lang): void {
      keep(LAST, lang);
      this.router!.replaceUpsertSearchParam({ lang: [lang] });
      this.applyLang(lang);
    }

    /** the texts of t(key) follow the variables (GlobalStyle), what CSS cannot switch follows the message */
    private applyLang(lang: Lang): void {
      setLanguage(lang);
      w.document.documentElement.lang = lang;
      for (const one of languages) this.style.setProperty(`--show-${one}`, one === lang ? 'inline' : 'none');
      this.publishMessage({ type: LANG_CHANGED, data: lang });
    }
  }

  return w.customElements.whenDefined(studioAppBodyTagName);
};

export default defineStudioAppBody;
