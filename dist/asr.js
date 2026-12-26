import { createRequire } from "node:module";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
// src/asr.ts
const RATE = 16e3;
const TAIL = new Float32Array(RATE);
const { addon, model } = workerData;
const rec = new (createRequire(import.meta.url)(addon)).OnlineRecognizer({
	featConfig: {
		sampleRate: RATE,
		featureDim: 128
	},
	modelConfig: {
		transducer: {
			encoder: join(model, "encoder.int8.onnx"),
			decoder: join(model, "decoder.int8.onnx"),
			joiner: join(model, "joiner.int8.onnx")
		},
		tokens: join(model, "tokens.txt"),
		numThreads: 2,
		provider: "cpu"
	},
	decodingMethod: "greedy_search",
	enableEndpoint: true,
	rule1MinTrailingSilence: 30,
	rule2MinTrailingSilence: .8,
	rule3MinUtteranceLength: 60
});
let stream = rec.createStream();
let last = "";
const emit = (e) => parentPort?.postMessage(e);
function hear(samples) {
	stream.acceptWaveform({
		samples,
		sampleRate: RATE
	});
	while (rec.isReady(stream)) rec.decode(stream);
	return rec.getResult(stream).text.trim();
}
parentPort?.on("message", (m) => {
	if (m === "open") {
		stream = rec.createStream();
		last = "";
		return;
	}
	const text = hear(m);
	if (text && text !== last) {
		if (!last) emit({ type: "speechstart" });
		last = text;
		emit({
			type: "interim",
			text
		});
	}
	if (!rec.isEndpoint(stream)) return;
	const whole = hear(TAIL);
	if (whole) emit({
		type: "final",
		text: whole
	});
	stream = rec.createStream();
	last = "";
});
export {};
