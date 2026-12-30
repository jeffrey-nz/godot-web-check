export type Rect = [x: number, y: number, width: number, height: number];
export type Status = Record<string, unknown>;

export interface Operators {
  eq?: unknown; ne?: unknown; gt?: number; ge?: number; lt?: number; le?: number; match?: string;
}
/** Every pair must hold: an exact value, or an object of operators. A function needs a .mjs file. */
export type Want = Record<string, unknown | Operators> | ((status: Status) => boolean);

export interface Expect extends Operators {
  key: string;
  what?: string;
  truthy?: boolean;
  empty?: boolean;
  rect?: boolean;
  inside?: boolean;
  insideSafe?: boolean;
  timing?: boolean;
}
export interface Finger { at?: string; xy?: [number, number]; dx?: number; dy?: number; id?: number }

export interface Step {
  wait?: number;
  shot?: string;
  click?: [number, number];
  tap?: [number, number];
  key?: string;
  pad?: 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'lt' | 'rt' | 'back' | 'start' | 'l3' | 'r3'
    | 'dpad-up' | 'dpad-down' | 'dpad-left' | 'dpad-right';
  press?: string;
  touch?: string;
  drag?: string | [number, number];
  to?: string | [number, number];
  fingers?: 'start' | 'move' | 'end' | 'cancel';
  points?: Finger[];
  reload?: boolean;
  until?: Want;
  timeout?: number;
  check?: Expect | Expect[];
  canvas?: 'covers';
  audio?: 'plays' | 'silent';
  tries?: number;
  again?: Step | Step[];
}
export interface Case {
  name: string;
  query?: string;
  width?: number;
  height?: number;
  mobile?: boolean;
  iphone?: boolean;
  userAgent?: string;
  standalone?: boolean;
  safeArea?: [left: number, top: number, right: number, bottom: number];
  until?: Want;
  timeout?: number;
  steps?: Step[];
  expect?: Expect[];
}
export interface Config {
  prefix?: string;
  query?: string;
  width?: number;
  height?: number;
  refFps?: number;
  slowCap?: number;
  busyAt?: number;
  quietWait?: number;
  bootTimeout?: number;
  cases?: Case[];
}
export type OnRequest = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, path: string) => boolean | void;

export interface Options {
  config?: Config;
  out?: string | null;
  page?: string;
  browser?: string;
  browserArgs?: string[];
  gpu?: boolean;
  isolate?: boolean;
  bootOnly?: boolean;
  log?: (line: string) => void;
  onRequest?: OnRequest;
}
export interface Result { case: string; verdict: 'pass' | 'fail' | 'skip'; what: string; detail: string }
export interface Report { status: 'passed' | 'failed' | 'skipped'; failed: number; skipped: number; results: Result[] }

export function check(dir: string, options?: Options): Promise<Report>;
export function serve(dir: string, options?: { port?: number; page?: string; isolate?: boolean; onRequest?: OnRequest }):
  Promise<{ url: string; missing: string[]; close(): Promise<void> }>;
export function judge(status: Status, expect: Expect, view?: { width: number; height: number; safeArea?: number[] }):
  { ok: boolean; value: unknown; problem?: string };
export function holds(status: Status | null, want: Want): boolean;
export function problems(config: Config): string[];
