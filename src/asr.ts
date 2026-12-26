// Speech to text on this PC's processor (spec 014), a worker thread of the daemon: sherpa-onnx (k2-fsa, Apache-2.0) with NVIDIA's
// streaming Nemotron 0.6B. In: 16 kHz float audio, or 'open' for a new listener. Out: the words so far, then each finished stretch.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';

export type AsrEvent = { type: 'speechstart' } | { type: 'interim' | 'final'; text: string };
type Stream = { acceptWaveform(w: { samples: Float32Array; sampleRate: number }): void };
type Recognizer = {
  createStream(): Stream;
  isReady(s: Stream): boolean;
  decode(s: Stream): void;
  isEndpoint(s: Stream): boolean;
  getResult(s: Stream): { text: string };
};

const RATE = 16000;
// The model reads half a second ahead, so the last words come out only once that much audio follows them.
const TAIL = new Float32Array(RATE);

const { addon, model } = workerData as { addon: string; model: string };
const sherpa = createRequire(import.meta.url)(addon) as { OnlineRecognizer: new (c: unknown) => Recognizer };
const rec = new sherpa.OnlineRecognizer({
  featConfig: { sampleRate: RATE, featureDim: 128 },
  modelConfig: {
    transducer: {
      encoder: join(model, 'encoder.int8.onnx'),
      decoder: join(model, 'decoder.int8.onnx'),
      joiner: join(model, 'joiner.int8.onnx'),
    },
    tokens: join(model, 'tokens.txt'),
    numThreads: 2,
    provider: 'cpu',
  },
  decodingMethod: 'greedy_search',
  enableEndpoint: true,
  rule1MinTrailingSilence: 30, // silence with no words before it: nothing to finish
  rule2MinTrailingSilence: 0.8,
  rule3MinUtteranceLength: 60,
});
let stream = rec.createStream();
let last = '';
const emit = (e: AsrEvent): void => parentPort?.postMessage(e);

function hear(samples: Float32Array): string {
  stream.acceptWaveform({ samples, sampleRate: RATE });
  while (rec.isReady(stream)) rec.decode(stream);
  return rec.getResult(stream).text.trim();
}

parentPort?.on('message', (m: 'open' | Float32Array) => {
  if (m === 'open') {
    stream = rec.createStream();
    last = '';
    return;
  }
  const text = hear(m);
  if (text && text !== last) {
    if (!last) emit({ type: 'speechstart' });
    last = text;
    emit({ type: 'interim', text });
  }
  if (!rec.isEndpoint(stream)) return;
  const whole = hear(TAIL);
  if (whole) emit({ type: 'final', text: whole });
  stream = rec.createStream();
  last = '';
});
