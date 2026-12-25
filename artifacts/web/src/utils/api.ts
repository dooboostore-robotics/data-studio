import type { Episode, Line } from './cuts.ts';
import { tText, type Said } from '../components/shared.ts';

export interface RecordingRow { name: string; bytes: number; seconds: number | null; episodes: number; reviewed: number; error?: string }
export interface Recording { start: number; end: number; cameras: string[]; strip: Record<string, number[]>; lines: Line[]; episodes: Episode[]; revision: string; block: number }
export interface ExportState { running: boolean; ready: boolean; next: string; line?: string; done?: boolean; out?: string; error?: string }

export class Refused extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (response.status === 401) location.reload(); // the server was started again: the PIN page
  const body = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
  if (!response.ok || body.ok === false) throw new Refused(body.error ?? response.statusText, response.status);
  return body;
}

export const link = (path: string, query: Record<string, string | number>) => `${path}?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`;
export const get = <T>(path: string, query: Record<string, string | number> = {}) => ask<T>(link(path, query));
/** leaving: goes on when the page is closed. Browsers allow 64 KB */
export function post<T>(path: string, values: object, leaving = false): Promise<T> {
  const body = JSON.stringify(values);
  return ask<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: leaving && body.length < 60_000 });
}

/** what the server said, in English → in every language, when it is one of these */
export function inTheLanguage(message: string): Said {
  const known: Record<string, string> = {
    'no episode was seen by a person and marked as success': 'data-studio.api.no_episode_was_seen_by',
    'srf bag info listed no topics': 'data-studio.api.srf_bag_info_listed_no',
    'less than 20 GB left on the disk: nothing is exported': 'data-studio.api.less_than_20_gb_left',
    'less than 20 GB left on the disk: no more pictures are unpacked': 'data-studio.api.less_than_20_gb_left_2',
  };
  return known[message] ? tText(known[message]) : message;
}
