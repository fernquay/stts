// Floor tests only: mute (the mic feeds a recogniser), loopback only, nothing private in a public repo.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createActor } from 'xstate';
import { LocalRecognition } from '../web/localRecognition';
import { pageMachine } from '../web/machine';

function start(talking: () => boolean = () => false) {
  const startMic = vi.fn();
  const sendTurn = vi.fn();
  const playClip = vi.fn();
  const deliver = vi.fn();
  const stopAudio = vi.fn();
  const actor = createActor(
    pageMachine.provide({
      guards: { stillTalking: talking },
      actions: { startMic, sendTurn, playClip, deliver, stopAudio },
    }),
  ).start();
  return { actor, startMic, sendTurn, playClip, deliver, stopAudio };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('mute', () => {
  it('a one-off notice speaks with the mic off; a plain tts still starts it for barge-in', () => {
    const n = start();
    n.actor.send({ type: 'ENQUEUE', clips: ['video done'], notice: true });
    vi.advanceTimersByTime(3000);
    expect(n.startMic).not.toHaveBeenCalled();
    const p = start();
    p.actor.send({ type: 'ENQUEUE', clips: ['hello'] });
    vi.advanceTimersByTime(3000);
    expect(p.startMic).toHaveBeenCalled();
  });

  it('mute: nothing restarts the mic while paused', () => {
    const { actor, startMic } = start();
    actor.send({ type: 'PAUSE', trusted: true });
    actor.send({ type: 'MIC_ERROR' });
    actor.send({ type: 'WATCHDOG' });
    actor.send({ type: 'REQUEST', kind: 'listen' });
    actor.send({ type: 'QUEUE_EMPTY' });
    vi.advanceTimersByTime(60000);
    expect(actor.getSnapshot().matches({ mic: 'paused' })).toBe(true);
    expect(startMic).not.toHaveBeenCalled();
  });

  it('typed while paused still produces a turn and never starts the mic', () => {
    const { actor, startMic, deliver } = start();
    actor.send({ type: 'PAUSE', trusted: true });
    actor.send({ type: 'TYPED', text: 'hi', part: 1 });
    vi.advanceTimersByTime(60000);
    expect(deliver).toHaveBeenCalledWith(expect.anything(), { text: 'hi', source: 'typed', interrupted: null });
    expect(actor.getSnapshot().matches({ mic: 'paused' })).toBe(true);
    expect(startMic).not.toHaveBeenCalled();
  });

  it('untrusted pause and resume are ignored', () => {
    const { actor } = start();
    actor.send({ type: 'PAUSE', trusted: false });
    expect(actor.getSnapshot().matches({ mic: 'live' })).toBe(true);
    actor.send({ type: 'PAUSE', trusted: true });
    actor.send({ type: 'RESUME', trusted: false });
    expect(actor.getSnapshot().matches({ mic: 'paused' })).toBe(true);
  });

  it('paused stays paused through speech: no mic during playback', () => {
    const { actor, startMic } = start();
    actor.send({ type: 'PAUSE', trusted: true });
    actor.send({ type: 'ENQUEUE', clips: ['a', 'b'], listen: true });
    vi.advanceTimersByTime(20000);
    actor.send({ type: 'CLIP_ENDED' });
    actor.send({ type: 'CLIP_ENDED' });
    expect(actor.getSnapshot().matches({ mic: 'paused' })).toBe(true);
    expect(startMic).not.toHaveBeenCalled();
  });
});

it('mute: the local recogniser sends no audio after abort', async () => {
  const sent: unknown[] = [];
  let mic: (e: { data: Float32Array }) => void = () => {};
  class Sock {
    static OPEN = 1;
    readyState = 1;
    send = (d: unknown) => sent.push(d);
    close = () => {};
  }
  vi.stubGlobal('location', { protocol: 'http:', host: '127.0.0.1' });
  vi.stubGlobal('WebSocket', Sock);
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal(
    'AudioContext',
    class {
      audioWorklet = { addModule: async () => {} };
      createMediaStreamSource = () => ({ connect: () => {} });
      close = async () => {};
    },
  );
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      port = {
        set onmessage(f: typeof mic) {
          mic = f;
        },
      };
    },
  );
  const r = new LocalRecognition();
  r.start({} as MediaStreamTrack);
  await vi.waitFor(() => {
    mic({ data: new Float32Array(1) });
    expect(sent.length).toBeGreaterThan(0);
  });
  const before = sent.length;
  r.abort();
  mic({ data: new Float32Array(1) });
  expect(sent.length).toBe(before);
  vi.unstubAllGlobals();
});

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === 'components') return [];
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|mjs|js)$/.test(n) ? [p] : [];
  });
const COMMENT = /^\s*(\/\/|\/?\*)/;

it('no code line in src, web or scripts needs our drive, ops repos or account folders', () => {
  const bad = ['src', 'web', 'scripts'].flatMap(files).flatMap((f) =>
    readFileSync(f, 'utf8')
      .split(/\r?\n/)
      .filter((l) => !COMMENT.test(l) && /[A-Z]:[\\/]|mkb-(agentops|winops|vpsops)|personal-markkennethbadilla/.test(l))
      .map((l) => `${f}: ${l.trim()}`),
  );
  expect(bad).toEqual([]);
});

it('the daemon and Piper bind 127.0.0.1 only', () => {
  const d = readFileSync('src/daemon.ts', 'utf8');
  expect(d).toContain("hostname: '127.0.0.1'");
  expect(d).toContain("'--host', '127.0.0.1'");
  expect(d).not.toMatch(/hostname: '0\.0\.0\.0'|'--host', '0\.0\.0\.0'/);
});

describe('loopback only', () => {
  it('a web page or a rebound name is refused; this PC, the page and the tailnet name are not', async () => {
    const { app, deps } = await import('../src/daemon');
    vi.spyOn(deps, 'log').mockImplementation(() => {});
    const status = async (headers: Record<string, string>) => (await app.request('/api/ping', { headers })).status;
    expect(await status({ host: '127.0.0.1:15986' })).toBe(200);
    expect(await status({ host: '127.0.0.1:15986', origin: 'http://127.0.0.1:15986' })).toBe(200);
    expect(await status({ host: 'pc.tail1.ts.net', origin: 'https://pc.tail1.ts.net' })).toBe(200);
    expect(await status({ host: '127.0.0.1:15986', origin: 'https://evil.example' })).toBe(403);
    expect(await status({ host: '127.0.0.1:15986', origin: 'https://evil.tail2.ts.net' })).toBe(403);
    expect(await status({ host: 'evil.example:15986' })).toBe(403);
  });
});
