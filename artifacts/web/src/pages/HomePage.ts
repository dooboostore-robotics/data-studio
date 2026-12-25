// <data-home>: the front door, a button for each page. A page whose folder was not given at the start says how to give it
import { elementDefine, onConnectedAfter, onConnectedBodyLight } from '@dooboostore/simple-web-component';
import { t } from '../components/shared.ts';
import { GlobalStyle } from '../styles/GlobalStyle.ts';
import { get } from '../utils/api.ts';

export default (w: Window & typeof globalThis) => {
  const tagName = 'data-home';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class DataHome extends w.HTMLElement {
    @onConnectedBodyLight
    render() {
      const door = (page: string, title: string, text: string, options: string) => `
          <a id="${page}" href="/${page}">
            <strong>${title}</strong>
            <span class="about">${text}</span>
            <span class="off" hidden>${t('data-studio.home_page.start_with', `<code>${options}</code>`)}</span>
          </a>`;
      return `
        <style>${GlobalStyle}</style>
        <language-select></language-select>
        <h1>data-<span class="accent">studio</span></h1>
        <nav>
          ${door('labeler', t('data-studio.home_page.labeling'), t('data-studio.home_page.labeling_about'), '--sessions … --classes …')}
          ${door('editor', t('data-studio.home_page.imitation'), t('data-studio.home_page.imitation_about'), '--recordings …')}
        </nav>`;
    }

    @onConnectedAfter
    async ready() {
      const { pages } = await get<{ pages: string[] }>('/api/pages');
      for (const door of this.querySelectorAll('nav a')) {
        if (pages.includes(door.id)) continue;
        door.removeAttribute('href');
        door.querySelector<HTMLElement>('.off')!.hidden = false;
      }
    }
  }

  return tagName;
};
