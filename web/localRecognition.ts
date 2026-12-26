// The local engine (spec 014) in the shape of Chrome's SpeechRecognition, so the page machine is unchanged: the mic track goes to the
// daemon over /asr and the words come back. Nothing leaves the page after abort, which is what mute relies on.
import type { AsrEvent } from '../src/asr.ts';
import workletSrc from './pcm-worklet.js?raw';

type Result = ArrayLike<{ transcript: string }> & { isFinal: boolean };
const plain = (text: string, isFinal: boolean): Result => Object.assign([{ transcript: text }], { isFinal });
const RETRY_MS = 500;
// Audio kept while the engine is still loading or reconnecting: 30 s of 100 ms blocks.
const WAITING_MAX = 300;

export class LocalRecognition {
  onnote: ((text: string) => void) | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error?: string }) => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  onaudiostart: (() => void) | null = null;
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null = null;
  private results: Result[] = [];
  private live = '';
  private waiting: Float32Array<ArrayBuffer>[] = [];
  private running = false;
  private ctx: AudioContext | null = null;
  private sock: WebSocket | null = null;

  start(track?: MediaStreamTrack): void {
    this.running = true;
    void this.open(track).catch((e: unknown) => {
      this.onnote?.(`local engine failed: ${String(e)}`);
      this.onerror?.({ error: 'audio-capture' });
      this.abort();
    });
  }

  abort(): void {
    if (!this.running) return;
    this.running = false;
    this.waiting = [];
    this.sock?.close();
    void this.ctx?.close();
    queueMicrotask(() => this.onend?.());
  }

  private async open(track?: MediaStreamTrack): Promise<void> {
    if (!track) throw new Error('no microphone');
    const ctx = new AudioContext({ sampleRate: 16000 });
    this.ctx = ctx;
    const url = URL.createObjectURL(new Blob([workletSrc], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    if (!this.running) return;
    const node = new AudioWorkletNode(ctx, 'pcm');
    node.port.onmessage = (e: MessageEvent<Float32Array<ArrayBuffer>>) => {
      if (!this.running) return;
      if (this.sock?.readyState === WebSocket.OPEN) this.sock.send(e.data);
      else if (this.waiting.push(e.data) > WAITING_MAX) this.waiting.shift();
    };
    ctx.createMediaStreamSource(new MediaStream([track])).connect(node);
    this.connect();
    this.onstart?.();
    this.onaudiostart?.();
  }

  private connect(): void {
    const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/asr`);
    this.sock = s;
    s.onopen = () => {
      for (const f of this.waiting.splice(0)) s.send(f);
    };
    s.onmessage = (e) => this.running && this.handle(JSON.parse(String(e.data)) as AsrEvent);
    s.onclose = () => {
      if (!this.running) return;
      this.onnote?.('local engine connection lost, reconnecting');
      if (this.live) this.handle({ type: 'final', text: this.live }); // words still forming are kept as heard
      setTimeout(() => this.running && this.connect(), RETRY_MS);
    };
  }

  private handle(e: AsrEvent): void {
    if (e.type === 'speechstart') {
      this.onspeechstart?.();
      return;
    }
    const at = this.results.length;
    this.live = e.type === 'interim' ? e.text : '';
    if (e.type === 'final') this.results.push(plain(e.text, true));
    this.onresult?.({
      resultIndex: at,
      results: e.type === 'final' ? this.results : [...this.results, plain(e.text, false)],
    });
    if (e.type === 'final') this.onspeechend?.();
  }
}
