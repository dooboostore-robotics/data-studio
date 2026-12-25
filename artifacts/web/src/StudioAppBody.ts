import { elementDefine, SwcAppMixin, type SwcAppInterface } from '@dooboostore/simple-web-component';
import { languages, setLanguage } from './utils/i18n.ts';

export const studioAppBodyTagName = 'swc-app-studio-body';

export interface StudioAppBody extends SwcAppInterface { chooseLanguage(): void }

export const defineStudioAppBody = async (w: Window) => {
  const existing = w.customElements.get(studioAppBodyTagName);
  if (existing) return existing;

  @elementDefine(studioAppBodyTagName, { window: w, extends: 'body' })
  class StudioAppBodyImpl extends SwcAppMixin(w.HTMLBodyElement) implements StudioAppBody {
    override onConnected(): void {}
    override onDisconnected(): void {}
    override onSwcAppConnected(): void {}

    /** ?lang=, else the language of the browser. index.ts calls it when there is a router and before any page: they write their texts once */
    chooseLanguage(): void {
      const known = (name: string | null) => languages.find((lang) => lang === (name ?? '').split('-')[0].toLowerCase());
      const lang = known(this.router!.getSearchParams().get('lang')) ?? known(w.navigator.language) ?? 'en';
      setLanguage(lang);
      w.document.documentElement.lang = lang;
    }
  }

  return w.customElements.whenDefined(studioAppBodyTagName);
};

export default defineStudioAppBody;
