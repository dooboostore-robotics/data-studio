// <box-list>: a row for every box, and the keys. Rows change the box through page.edit. Says 'picked' and 'class' { variant }
import { elementDefine, emitCustomEvent, eventChangeDelegateLight, eventClickDelegateLight, onConnectedBodyLight, query, replaceChildren } from '@dooboostore/simple-web-component';
import type { LabelerPage } from '../utils/box_edit.ts';
import { colorFor, hasManualFace, isOccluded } from '../utils/boxes.ts';
import { el } from '../utils/el.ts';
import { tr } from '../utils/i18n.ts';
import { t } from './shared.ts';
import { axisText } from './LabelCanvas.ts';

export interface BoxList extends HTMLElement { page: LabelerPage; show(): void }

export default (w: Window & typeof globalThis) => {
  const tagName = 'box-list';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class BoxListImpl extends w.HTMLElement implements BoxList {
    page!: LabelerPage;
    @query('#boxCount') private count!: HTMLElement;

    @onConnectedBodyLight
    render() {
      const key = (keys: string, text: string) => `<b>${keys}</b> ${text}`, dot = (color: string, text: string) => `<span style="color:${color}">●</span> ${text}`;
      return `
        <h4>${t('data-studio.box_list.boxes')} <span id="boxCount" class="meta"></span></h4>
        <div id="boxList"></div>
        <div id="keys">
          ${key('Enter', t('data-studio.box_list.review_next_unreviewed'))} · ${key('Shift+Enter', t('data-studio.box_list.review_next_image'))}<br>
          ${key('1~9, 0', t('data-studio.box_list.class_of_the_selected_box'))}<br>
          ${key(t('data-studio.box_list.right_click_a_box'), t('data-studio.box_list.class_menu'))} · ${key(t('data-studio.box_list.right_click_a_grey_box'), t('data-studio.box_list.filtered_detection_use_it_add'))}<br>
          ${key('C', t('data-studio.box_list.copy_previous_labels'))} · ${key('Ctrl+Z', t('data-studio.box_list.undo'))}<br>
          ${key('Tab', t('data-studio.box_list.next_box'))} · ${key('Shift+arrows', t('data-studio.box_list.nudge_box_1px'))}<br>
          ${key('A', t('data-studio.box_list.auto'))} · ${key('Shift+A', t('data-studio.box_list.auto_all_unlabeled_unreviewed'))} · ${key('R', 'SAM')} · ${key('S', t('data-studio.box_list.save'))} · ${key('Del', t('data-studio.box_list.delete'))}<br>
          ${key('←/→', t('data-studio.box_list.previous_next_image'))}<br>
          ${key('L', t('data-studio.box_list.lying_standing'))} · ${key('[ / ]', t('data-studio.box_list.long_axis_5'))} · ${key('Shift+L', t('data-studio.box_list.clear_angle'))} · ${t('data-studio.box_list.drag_the_pink_end_to')}<br>
          ${key(t('data-studio.box_list.shift_click_a_face_handle'), t('data-studio.box_list.toggle_hidden_face_dashed'))} · ${t('data-studio.box_list.drag_the_sidebar_edges_to')}<br>
          ${key(t('data-studio.box_list.wheel'), t('data-studio.box_list.zoom'))} · ${key(t('data-studio.box_list.right_middle_button_or_space'), t('data-studio.box_list.pan'))} · ${key('F', t('data-studio.box_list.reset_zoom'))}<br>
          <span>${t('data-studio.box_list.dots')} ${dot('var(--good)', t('data-studio.box_list.reviewed'))} ${dot('var(--warn)', t('data-studio.box_list.auto_unreviewed'))} ${dot('#3a4658', t('data-studio.common.none'))}</span><br>
          <span>${t('data-studio.box_list.heavily_occluded_excluded_from_training', 'visible_ratio 0.2 &lt; 0.3')}</span>
        </div>`;
    }

    @replaceChildren('#boxList')
    show() {
      const { edit, classes } = this.page;
      this.count.textContent = edit.boxes.length ? String(edit.boxes.length) : tr('data-studio.common.none');
      return edit.boxes.map((box, index) => {
        const color = el('span', { className: 'sw' });
        color.style.background = colorFor(box.variant);
        const variant = el('select', {}, ...classes.map((name) => new w.Option(name, name)));
        variant.value = box.variant;
        const button = (name: string, text: string, title: string, hidden = false) => { const b = el('button', { textContent: text, title, hidden, className: name === 'axis' ? 'axis' : '' }); b.dataset.box = name; return b; };
        const row = el('div', { className: 'boxRow' + (index === edit.selected ? ' sel' : '') }, color, String(index + 1), variant,
          el('input', { type: 'checkbox', checked: isOccluded(box), title: tr('data-studio.box_list.heavily_occluded_truncated_excluded_from') }),
          button('axis', axisText(box), tr('data-studio.box_list.lying_standing_hint')),
          button('clear', '∅', tr('data-studio.box_list.clear_angle_shift_l_keep'), box.axis_deg == null),
          button('face', hasManualFace(box) ? tr('data-studio.box_list.face') : tr('data-studio.box_list.face_2'), tr('data-studio.box_list.toggle_manual_faces_drag_the')),
          button('delete', '✕', tr('data-studio.box_list.delete_2')));
        row.dataset.index = String(index);
        return row;
      });
    }

    /** the box of the row that was touched is the picked one */
    private pick(e: Event) {
      this.page.edit.selected = Number((e.target as Element).closest<HTMLElement>('.boxRow')!.dataset.index);
      return this.page.edit;
    }

    @eventClickDelegateLight('.boxRow')
    onRow(e: MouseEvent) {
      const target = e.target as HTMLElement, name = target.dataset.box;
      if (target.localName === 'input') return;
      const edit = this.pick(e);
      if (name === 'axis') edit.setLying(!edit.box!.lying);
      else if (name === 'clear') edit.clearAxis();
      else if (name === 'face') edit.toggleFaces();
      else if (name === 'delete') edit.remove();
      else {
        if (target.localName !== 'select') (w.document.activeElement as HTMLElement | null)?.blur();
        this.picked();
        this.page.show(target.localName !== 'select'); // a list that was opened stays open
      }
    }

    @eventChangeDelegateLight('.boxRow input')
    onOccluded(e: Event) {
      const { edit } = this.page, before = edit.selected;
      this.pick(e).setOccluded((e.target as HTMLInputElement).checked);
      edit.selected = before; // only looked at: another box stays picked
      this.page.show();
    }

    @eventChangeDelegateLight('.boxRow select')
    onClass(e: Event) {
      this.pick(e);
      this.chosen((e.target as HTMLSelectElement).value);
      (e.target as HTMLElement).blur();
    }

    @emitCustomEvent('picked')
    picked() { return {}; }
    @emitCustomEvent('class')
    chosen(variant: string) { return { variant }; }
  }

  return tagName;
};
