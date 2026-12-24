/**
 * Offline render on the WASM backend, bit-identical to the interpreter
 * (packages/engine's differential gate) and many times faster. Falls back
 * to the interpreter, with a note on stderr, only when a program cannot be
 * compiled; an error while rendering is a real error and propagates.
 *
 * A program with several independent outs (a drum kit) renders one voice per
 * worker thread. The voices are summed in program order, so the result does
 * not depend on scheduling. Each voice is rounded to f32 before the sum, so
 * against a single-threaded render a 24-bit sample can differ by one step.
 */

import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

import { getRegistry } from "auxlang/dsp/define";
import { type StereoBuffers, render } from "auxlang/runtime/render";
import type { Program } from "auxlang/types";
import { createWasmEngine } from "auxlang/wasm/host/create-wasm-engine";
import type { WasmEngine } from "auxlang/wasm/host/wasm-engine";

import { splitVoices } from "./split-voices";

/** The worklet's quantum, which the engine's own renders use. */
const BLOCK = 128;
/** Below this a voice renders faster than a worker starts. */
const MIN_SPLIT_SECONDS = 5;

interface VoiceJob {
	readonly kind: "aux-voice";
	readonly program: Program;
	readonly seconds: number;
	readonly sampleRate: number;
	readonly l: Float32Array;
	readonly r: Float32Array;
}

export async function renderOffline(
	program: Program,
	seconds: number,
	sampleRate: number,
): Promise<StereoBuffers> {
	const voices = seconds < MIN_SPLIT_SECONDS ? [program] : splitVoices(program);
	const samples = Math.round(seconds * sampleRate);
	const jobs = voices.map(
		(voice): VoiceJob => ({
			kind: "aux-voice",
			program: voice,
			seconds,
			sampleRate,
			l: new Float32Array(new SharedArrayBuffer(samples * 4)),
			r: new Float32Array(new SharedArrayBuffer(samples * 4)),
		}),
	);
	const [first, ...others] = jobs as [VoiceJob, ...VoiceJob[]];
	const running = Promise.all(others.map(renderInWorker));
	renderVoice(first);
	await running;
	if (others.length === 0) return first;

	return { l: sum(jobs.map((job) => job.l)), r: sum(jobs.map((job) => job.r)) };
}

function sum(voices: readonly Float32Array[]): Float32Array {
	const total = new Float64Array((voices[0] as Float32Array).length);
	for (const voice of voices) {
		for (let i = 0; i < total.length; i++) total[i] = (total[i] as number) + (voice[i] as number);
	}
	return new Float32Array(total);
}

function renderVoice({ program, seconds, sampleRate, l, r }: VoiceJob): void {
	let engine: WasmEngine;
	try {
		engine = createWasmEngine(program, sampleRate, getRegistry());
	} catch (err) {
		console.error(`aux-render: note: WASM compile failed, using the interpreter: ${err}`);
		const reference = render(program, seconds, sampleRate);
		l.set(reference.l);
		r.set(reference.r);
		return;
	}
	for (let at = 0; at < l.length; at += BLOCK) {
		engine.renderBlock(l, r, at, Math.min(BLOCK, l.length - at));
	}
}

/** The bundle is one file, so a worker is this same script (see `runVoiceWorker`). */
function renderInWorker(job: VoiceJob): Promise<void> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL(import.meta.url), { workerData: job });
		let done = false;
		worker.once("message", () => {
			done = true;
			resolve();
		});
		worker.once("error", reject);
		worker.once("exit", (code) => {
			if (!done) reject(new Error(`voice worker exited (code ${code}) before finishing`));
		});
	});
}

/** In a voice worker: render the voice and return true. On the main thread: false. */
export function runVoiceWorker(): boolean {
	if (isMainThread || workerData?.kind !== "aux-voice") return false;
	renderVoice(workerData as VoiceJob);
	parentPort?.postMessage("done");
	return true;
}
