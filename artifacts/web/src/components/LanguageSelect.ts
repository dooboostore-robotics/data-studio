// <language-select>: the language of the page, one choice for every file in artifacts/lang
import { elementDefine, eventChangeDelegateLight, onConnectedBodyLight, subscribeSwcAppMessageBehaviorConnectedDone } from '@dooboostore/simple-web-component';
import { LANG_CHANGED, type StudioAppBody } from '../StudioAppBody.ts';
import { language, languages } from '../utils/i18n.ts';

export default (w: Window & typeof globalThis) => {
  const tagName = 'language-select';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class LanguageSelect extends w.HTMLElement {
    @onConnectedBodyLight
    render() { return `<select id="language" aria-label="Language">${languages.map((code) => `<option value="${code}">${code.toUpperCase()}</option>`).join('')}</select>`; }

    @subscribeSwcAppMessageBehaviorConnectedDone(LANG_CHANGED)
    renderLang() {
      const select = this.querySelector('select')!;
      select.value = language;
      select.title = new Intl.DisplayNames([language], { type: 'language' }).of(language) ?? language;
    }

    @eventChangeDelegateLight('#language')
    onChoice(e: Event) { (w.document.body as unknown as StudioAppBody).changeLang((e.target as HTMLSelectElement).value); }
  }

  return tagName;
};
