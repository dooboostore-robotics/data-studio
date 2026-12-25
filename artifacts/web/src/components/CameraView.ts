// <camera-view>: the pictures of every camera at one moment, side by side. Full pictures are asked for in blocks around that moment.
import { elementDefine, onConnectedBodyLight, replaceChildren } from '@dooboostore/simple-web-component';
import { get, link, type Recording } from '../utils/api.ts';
import { lastAt } from '../utils/cuts.ts';
import { el } from '../utils/el.ts';

type Block = Record<string, number[]>;

export interface CameraView extends HTMLElement {
  open(name: string, recording: Recording): void;
  /** Draws the last picture before t, at the start of the recording the first one. False = it is still on its way: ask again, and do not move on meanwhile. */
  show(t: number, playing: boolean): boolean;
  /** the time of the picture before (-1) or after (+1) t, of the first camera */
  next(t: number, direction: number): Promise<number | null>;
}

export default (w: Window & typeof globalThis) => {
  const tagName = 'camera-view';
  if (w.customElements.get(tagName)) return tagName;

  @elementDefine(tagName, { window: w })
  class CameraViewImpl extends w.HTMLElement implements CameraView {
    private name = '';
    private recording?: Recording;
    private blocks = new Map<number, Block | Promise<Block | null>>();
    private pictures = new Map<string, HTMLImageElement>();
    private shown: (HTMLImageElement | undefined)[] = [];

    @onConnectedBodyLight
    render() { return '<div class="cameras"></div>'; }

    @replaceChildren('.cameras')
    open(name: string, recording: Recording) {
      this.name = name;
      this.recording = recording;
      this.blocks = new Map();
      this.pictures.clear();
      this.shown = [];
      return recording.cameras.map((topic) => el('figure', {}, el('canvas'), el('figcaption', { textContent: topic })));
    }

    private at(t: number) { return Math.floor(t / this.recording!.block); }

    /** times of the pictures in a block; null when it could not be read */
    private block(number: number): Block | Promise<Block | null> {
      const known = this.blocks.get(number);
      if (known) return known;
      const { start, end } = this.recording!, { blocks, name } = this;
      if (number < this.at(start) || number > this.at(end)) return {};
      const asked = get<Block>('/api/block', { name, block: number }).then(
        (block) => { blocks.set(number, block); return block; },
        (error) => {
          if (this.blocks === blocks) this.dispatchEvent(new CustomEvent('trouble', { detail: error }));
          blocks.set(number, {}); // do not ask again and again: opening the recording once more does
          return null;
        });
      blocks.set(number, asked);
      return asked;
    }

    private picture(number: number, camera: number, index: number): HTMLImageElement {
      const key = `${number}/${camera}/${index}`;
      let image = this.pictures.get(key);
      if (!image) {
        image = new Image();
        image.src = link('/api/picture', { name: this.name, block: number, camera, index });
        this.pictures.set(key, image);
        if (this.pictures.size > 900) for (const old of [...this.pictures.keys()].slice(0, 300)) this.pictures.delete(old);
      }
      return image;
    }

    show(t: number, playing: boolean): boolean {
      const { recording } = this;
      if (!recording) return true;
      const number = this.at(t), now = this.block(number), before = this.block(number - 1);
      const after = this.block(number + 1), starts = number === this.at(recording.start);
      if (now instanceof Promise || before instanceof Promise) return false;
      let complete = true;
      recording.cameras.forEach((topic, camera) => {
        const times = now[topic] ?? [], index = lastAt(times, t), last = (before[topic]?.length ?? 0) - 1;
        const [block, at] = index >= 0 ? [number, index] : last >= 0 ? [number - 1, last] : !starts ? [] : times.length ? [number, 0] : [number + 1, 0];
        if (block === number + 1 && after instanceof Promise) { complete = false; return; }
        const image = block === undefined || (block > number && !(after as Block)[topic]?.length) ? undefined : this.picture(block, camera, at!);
        if (playing) for (let i = index + 1; i < Math.min(times.length, index + 16); i++) this.picture(number, camera, i);
        if (!image || image === this.shown[camera]) return;
        if (!image.complete) { complete = false; return; }
        this.shown[camera] = image;
        if (!image.naturalWidth) return; // could not be read
        const canvas = this.querySelectorAll('canvas')[camera];
        if (canvas.width !== image.naturalWidth || canvas.height !== image.naturalHeight) { canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; }
        canvas.getContext('2d')!.drawImage(image, 0, 0);
      });
      return complete;
    }

    async next(t: number, direction: number): Promise<number | null> {
      const topic = this.recording?.cameras[0];
      if (!topic) return null;
      const times: number[] = [];
      for (let n = this.at(t) - 1; n <= this.at(t) + 1; n++) times.push(...((await this.block(n))?.[topic] ?? []));
      return (direction > 0 ? times.find((x) => x > t + 1e-6) : times.findLast((x) => x < t - 1e-6)) ?? null;
    }
  }

  return tagName;
};
