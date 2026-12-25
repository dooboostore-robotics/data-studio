import type { Episode, Line } from './cuts.ts';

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
  const body = await response.json();
  if (!response.ok) throw new Refused(body.error ?? response.statusText, response.status);
  return body;
}

export const link = (path: string, query: Record<string, string | number>) => `${path}?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`;
export const get = <T>(path: string, query: Record<string, string | number> = {}) => ask<T>(link(path, query));
export function post<T>(path: string, values: object): Promise<T> {
  const body = JSON.stringify(values);
  return ask<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < 60_000 }); // goes on when the page is closed; browsers allow 64 KB
}
