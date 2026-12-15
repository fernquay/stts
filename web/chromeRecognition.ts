// Chrome's SpeechRecognition (spec 014), restarted at once when Chrome ends a session, words kept across restarts.

type Result = ArrayLike<{ transcript: string }> & { isFinal: boolean };
type Native = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  processLocally?: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
  onaudiostart: (() => void) | null;
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
};
type Ctor = new () => Native;

// Errors that only mean this session is over: the next one starts at once.
const RESTART = new Set(['no-speech', 'aborted', 'network']);
// A session that ended sooner than this waits before the restart, so a dead service never spins.
const QUICK_MS = 500;
const QUICK_WAIT_MS = 300;
// Sessions that end this soon after they start mean Chrome or another page keeps aborting them.
const SHORT_MS = 1000;
const BACKOFF_FROM = 3; // short sessions in a row before the wait grows
const LOCAL_AT = 6; // short sessions in a row before trying on-device recognition
const MAX_WAIT_MS = 5000;

const plain = (text: string, isFinal: boolean): Result => Object.assign([{ transcript: text }], { isFinal });

export class ChromeRecognition {
  continuous = true;
  interimResults = true;
  onnote: ((text: string) => void) | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error?: string }) => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  onaudiostart: (() => void) | null = null;
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null = null;
  // Results of sessions that ended; the live session's results follow them.
  private base: Result[] = [];
  private session: Result[] = [];
  private native: Native | null = null;
  private track: MediaStreamTrack | undefined;
  private running = false;
  private begun = false;
  private fatal = false;
  private short = 0;
  private local = false;

  start(track?: MediaStreamTrack): void {
    this.track = track;
    this.running = true;
    this.open();
  }

  stop(): void {
    this.running = false;
    this.native?.stop();
  }

  abort(): void {
    this.running = false;
    this.native?.abort();
  }

  private open(): void {
    const g = globalThis as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
    const C = g.SpeechRecognition ?? g.webkitSpeechRecognition;
    if (!C) {
      this.onerror?.({ error: 'service-not-allowed' });
      this.running = false;
      this.finish();
      return;
    }
    const n = new C();
    this.native = n;
    this.session = [];
    const at = Date.now();
    n.continuous = true;
    n.interimResults = true;
    n.lang = 'en-US';
    if (this.local) n.processLocally = true;
    let started = false;
    n.onstart = () => {
      started = true;
      if (this.begun) return;
      this.begun = true;
      this.onstart?.();
    };
    n.onaudiostart = () => this.native === n && this.onaudiostart?.();
    n.onspeechstart = () => this.native === n && this.onspeechstart?.();
    n.onspeechend = () => this.native === n && this.onspeechend?.();
    n.onresult = (e) => {
      if (this.native !== n) return;
      this.session = Array.from(e.results, (r) => plain(r[0]?.transcript ?? '', r.isFinal));
      this.onresult?.({ resultIndex: this.base.length + e.resultIndex, results: [...this.base, ...this.session] });
    };
    n.onerror = (e) => {
      // Chrome 159 answers start(track) with 'network' before any start; its own capture works, so use that.
      if (this.native === n && this.track && !started && e.error === 'network') this.track = undefined;
      if (this.native !== n || (e.error && RESTART.has(e.error))) return;
      this.fatal = true;
      this.onerror?.(e);
    };
    n.onend = () => {
      if (this.native !== n) return;
      this.native = null;
      // Words still forming when Chrome ended the session are kept as heard.
      const interim = this.session.at(-1)?.isFinal === false;
      this.base.push(...this.session.map((r) => plain(r[0]?.transcript ?? '', true)));
      this.session = [];
      if (!this.running || this.fatal) {
        this.finish();
        return;
      }
      if (interim) this.onresult?.({ resultIndex: this.base.length - 1, results: this.base });
      const again = (): void => {
        if (!this.running) {
          this.finish();
          return;
        }
        try {
          this.open();
        } catch {
          this.onerror?.({ error: 'network' });
          this.running = false;
          this.finish();
        }
      };
      // One log line per streak and per mode change, never one per restart.
      if (Date.now() - at < SHORT_MS) {
        this.short++;
        if (this.short === BACKOFF_FROM)
          this.onnote?.('sessions keep ending at once (mic busy or taken by another page), backing off');
        if (this.short === LOCAL_AT && !this.local) {
          this.local = true;
          this.onnote?.('switching to on-device recognition');
        } else if (this.short === LOCAL_AT * 2 && this.local) {
          this.local = false;
          this.onnote?.('on-device recognition did not help, back to the online service');
        }
      } else {
        if (this.short >= BACKOFF_FROM)
          this.onnote?.(`sessions stay open again (${this.local ? 'on-device' : 'online'})`);
        this.short = 0;
      }
      const wait =
        this.short >= BACKOFF_FROM
          ? Math.min(MAX_WAIT_MS, QUICK_WAIT_MS * 2 ** (this.short - BACKOFF_FROM)) + Math.random() * 200
          : Date.now() - at < QUICK_MS
            ? QUICK_WAIT_MS
            : 0;
      if (wait) setTimeout(again, wait);
      else again();
    };
    try {
      n.start(this.track);
    } catch {
      n.start();
    }
  }

  private finish(): void {
    this.base = [];
    this.begun = false;
    this.fatal = false;
    this.onend?.();
  }
}
