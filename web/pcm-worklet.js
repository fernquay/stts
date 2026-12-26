// Posts the mic's samples to the page in 100 ms blocks (spec 014). The AudioContext runs at 16 kHz, so the browser resamples.
class Pcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(1600);
    this.n = 0;
  }
  process(inputs) {
    for (const v of inputs[0]?.[0] ?? []) {
      this.buf[this.n++] = v;
      if (this.n < this.buf.length) continue;
      this.port.postMessage(this.buf.slice(0));
      this.n = 0;
    }
    return true;
  }
}
registerProcessor('pcm', Pcm);
