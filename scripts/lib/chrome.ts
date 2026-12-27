/**
 * A real Chrome, driven over its DevTools protocol, for the checks that only a browser can
 * make (CCB-S6-025). No dependency: the browser is the one installed on the machine, found
 * through `CHROME_PATH` or in its usual places, and it runs headless with a throwaway
 * profile. Needs Node 22 or later for the built-in WebSocket.
 *
 * Frames of another origin are separate targets; `frame()` attaches to one by its address.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeRemoval, removeTemp, tempDir } from './temp.js';

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function findChrome(): string | null {
  const env = process.env['CHROME_PATH'];
  const places = [
    env,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return places.find((p): p is string => typeof p === 'string' && p.length > 0 && existsSync(p)) ?? null;
}

interface Reply {
  [key: string]: unknown;
}

export interface LaunchOptions {
  width?: number;
  height?: number;
  /** A phone: touch input and a mobile viewport. */
  mobile?: boolean;
  /** A real window on this machine's screen. Everything else runs without one. */
  window?: boolean;
  port: number;
  /**
   * A profile folder to use again, so that what Chrome keeps between visits is there. It is the
   * caller's: make it with `tempDir` and remove it with `removeTemp` after the last visit. Without
   * one, every start gets a profile of its own, which is gone when the browser is closed.
   */
  profile?: string;
  /** Extra switches, e.g. `--force-prefers-reduced-motion`. */
  extra?: string[];
}

export interface Browser {
  /** The top page's session. */
  page: string;
  send(method: string, params?: Record<string, unknown>, session?: string): Promise<Reply>;
  /** Evaluates in a document and returns the value. Throws what the page threw. */
  run<T = unknown>(session: string, expression: string): Promise<T>;
  /** The session of the frame whose address matches, once it exists. */
  frame(match: (url: string) => boolean): Promise<string>;
  shot(file: string): Promise<void>;
  click(x: number, y: number): Promise<void>;
  mouse(type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', x: number, y: number, held?: boolean): Promise<void>;
  tap(x: number, y: number): Promise<void>;
  swipe(x0: number, y0: number, x1: number, y1: number, ms?: number): Promise<void>;
  key(key: string, code?: string, vk?: number): Promise<void>;
  /** Errors and warnings every document logged, with the document's kind in front. */
  errors: string[];
  /** Ends the browser, waits until it has ended, and removes the profile it was given. */
  close(): void;
  /** The same, but lets the browser write down first what it keeps between visits. */
  quit(): Promise<void>;
}

/** Browsers of this process that have not been closed: a check that throws leaves them here. */
const running = new Set<() => void>();
beforeRemoval(() => {
  for (const end of [...running]) end();
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** Waits without giving the program a turn: this also runs while the process is ending. */
const wait = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/** Ends a browser with everything it started, and returns when it is gone. Only this pid's tree. */
function endTree(proc: ChildProcess): void {
  const pid = proc.pid;
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    // Chrome is a dozen processes, and ending the first leaves the others holding the profile.
    if (alive(pid)) spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
  } else {
    proc.kill();
  }
  for (let i = 0; i < 100 && alive(pid); i++) wait(50);
}

export async function launch(o: LaunchOptions): Promise<Browser> {
  const path = findChrome();
  if (path === null) throw new Error('No Chrome found. Set CHROME_PATH to a Chrome or Chromium binary.');
  if (typeof WebSocket === 'undefined') throw new Error('This check needs Node 22 or later (built-in WebSocket).');
  const width = o.width ?? 1280;
  const height = o.height ?? 800;
  const profile = o.profile ?? tempDir('cinderella-chrome-');
  const scratch = join(profile, 'temp');
  mkdirSync(scratch, { recursive: true });
  const proc: ChildProcess = spawn(
    path,
    [
      ...(o.window ? [] : ['--headless=new']),
      '--no-first-run',
      '--hide-scrollbars',
      '--autoplay-policy=document-user-activation-required',
      `--remote-debugging-port=${String(o.port)}`,
      `--user-data-dir=${profile}`,
      `--window-size=${String(width)},${String(height)}`,
      // A phone has no hover and a coarse pointer. Touch emulation alone leaves the desktop's
      // answers to `(hover: hover)` in place, and every hover style then sticks after a tap.
      ...(o.mobile ? ['--blink-settings=primaryHoverType=1,availableHoverTypes=1,primaryPointerType=2,availablePointerTypes=2'] : []),
      ...(o.extra ?? []),
      'about:blank',
    ],
    // Chrome leaves files of its own in the temp folder when it is ended and not asked to go. They
    // go into the profile, and with it.
    { stdio: 'ignore', env: { ...process.env, TEMP: scratch, TMP: scratch, TMPDIR: scratch } },
  );
  const end = (): void => {
    if (!running.delete(end)) return;
    endTree(proc);
    if (o.profile === undefined) removeTemp(profile);
  };
  running.add(end);
  let url: string | null = null;
  for (let i = 0; i < 75 && url === null; i++) {
    await sleep(200);
    url = await fetch(`http://127.0.0.1:${String(o.port)}/json/version`)
      .then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>)
      .then((j) => j.webSocketDebuggerUrl)
      .catch(() => null);
  }
  if (url === null) {
    end();
    throw new Error('Chrome did not open its DevTools port.');
  }
  const ws = new WebSocket(url);
  await new Promise((r) => {
    ws.onopen = r;
  });
  let seq = 0;
  const pending = new Map<number, (r: Reply) => void>();
  const errors: string[] = [];
  const names = new Map<string, string>();
  ws.onmessage = (e: MessageEvent): void => {
    const m = JSON.parse(String(e.data)) as {
      id?: number;
      method?: string;
      sessionId?: string;
      result?: Reply;
      error?: unknown;
      params?: {
        exceptionDetails?: { text?: string; exception?: { description?: string } };
        entry?: { level: string; text: string; url?: string };
      };
    };
    const who = names.get(m.sessionId ?? '') ?? 'page';
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params?.exceptionDetails;
      errors.push(`${who}: ${(d?.exception?.description ?? d?.text ?? '').slice(0, 300)}`);
    }
    if (m.method === 'Log.entryAdded' && m.params?.entry && m.params.entry.level === 'error') {
      // A host page without a favicon is not this check's subject.
      if (!(m.params.entry.url ?? '').endsWith('/favicon.ico')) {
        errors.push(`${who}: ${m.params.entry.text.slice(0, 300)} ${m.params.entry.url ?? ''}`);
      }
    }
    if (m.id !== undefined) pending.get(m.id)?.(m.result ?? { error: m.error });
  };
  const send = (method: string, params: Record<string, unknown> = {}, session?: string): Promise<Reply> =>
    new Promise((done) => {
      const id = ++seq;
      pending.set(id, done);
      ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
    });
  interface Target {
    targetId: string;
    type: string;
    url: string;
  }
  const targets = async (): Promise<Target[]> => (await send('Target.getTargets'))['targetInfos'] as Target[];
  const attach = async (targetId: string): Promise<string> =>
    (await send('Target.attachToTarget', { targetId, flatten: true }))['sessionId'] as string;
  const top = (await targets()).find((t) => t.type === 'page');
  if (!top) throw new Error('Chrome has no page.');
  const page = await attach(top.targetId);
  await send('Runtime.enable', {}, page);
  await send('Log.enable', {}, page);
  await send('Page.enable', {}, page);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: o.mobile === true }, page);
  if (o.mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, page);
  const attached = new Map<string, { session: string; url: string }>();
  const frames = async (): Promise<{ session: string; url: string }[]> => {
    for (const f of (await targets()).filter((t) => t.type === 'iframe')) {
      const known = attached.get(f.targetId);
      if (known) {
        known.url = f.url;
        continue;
      }
      const session = await attach(f.targetId);
      await send('Runtime.enable', {}, session);
      await send('Log.enable', {}, session);
      attached.set(f.targetId, { session, url: f.url });
      names.set(session, f.url.includes('view=lightbox') ? 'view' : 'stream');
    }
    return [...attached.values()];
  };
  const mouse: Browser['mouse'] = async (type, x, y, held = false) => {
    await send(
      'Input.dispatchMouseEvent',
      {
        type,
        x,
        y,
        button: type === 'mouseMoved' && !held ? 'none' : 'left',
        buttons: type === 'mousePressed' || held ? 1 : 0,
        clickCount: type === 'mouseMoved' ? 0 : 1,
        pointerType: 'mouse',
      },
      page,
    );
  };
  const touch = (type: string, points: { x: number; y: number }[]): Promise<Reply> =>
    send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p) => ({ ...p, id: 1 })) }, page);
  return {
    page,
    send,
    errors,
    async run<T>(session: string, expression: string): Promise<T> {
      const r = (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: false }, session)) as {
        result?: { value?: T };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      };
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'threw');
      return r.result?.value as T;
    },
    async frame(match) {
      for (let i = 0; i < 80; i++) {
        const f = (await frames()).find((x) => match(x.url));
        if (f) return f.session;
        await sleep(100);
      }
      throw new Error('The frame did not appear.');
    },
    async shot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' }, page);
      writeFileSync(file, Buffer.from(r['data'] as string, 'base64'));
    },
    mouse,
    async click(x, y) {
      await mouse('mouseMoved', x, y);
      await mouse('mousePressed', x, y);
      await mouse('mouseReleased', x, y);
    },
    async tap(x, y) {
      await touch('touchStart', [{ x, y }]);
      await sleep(40);
      await touch('touchEnd', []);
    },
    async swipe(x0, y0, x1, y1, ms = 160) {
      await touch('touchStart', [{ x: x0, y: y0 }]);
      const n = Math.max(4, Math.round(ms / 16));
      for (let i = 1; i <= n; i++) {
        await sleep(ms / n);
        await touch('touchMove', [{ x: x0 + ((x1 - x0) * i) / n, y: y0 + ((y1 - y0) * i) / n }]);
      }
      await touch('touchEnd', []);
    },
    async key(key, code = key, vk = 0) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk }, page);
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }, page);
    },
    async quit() {
      const gone = new Promise<void>((done) => proc.once('exit', () => done()));
      void send('Browser.close').catch(() => undefined);
      await Promise.race([gone, sleep(10000)]);
      end();
    },
    close() {
      try {
        ws.close();
      } catch {
        /* already gone */
      }
      end();
    },
  };
}
