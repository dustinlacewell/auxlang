/**
 * Offline render on the WASM backend, bit-identical to the interpreter
 * (packages/engine's differential gate) and many times faster. Falls back
 * to the interpreter, with a note on stderr, only when a program cannot be
 * compiled; an error while rendering is a real error and propagates.
 */

import { getRegistry } from "auxlang/dsp/define";
import { type StereoBuffers, render } from "auxlang/runtime/render";
import type { Program } from "auxlang/types";
import { createWasmEngine } from "auxlang/wasm/host/create-wasm-engine";
import type { WasmEngine } from "auxlang/wasm/host/wasm-engine";

/** The worklet's quantum, which the engine's own renders use. */
const BLOCK = 128;

export function renderOffline(
	program: Program,
	seconds: number,
	sampleRate: number,
): StereoBuffers {
	let engine: WasmEngine;
	try {
		engine = createWasmEngine(program, sampleRate, getRegistry());
	} catch (err) {
		console.error(`aux-render: note: WASM compile failed, using the interpreter: ${err}`);
		return render(program, seconds, sampleRate);
	}
	const samples = Math.round(seconds * sampleRate);
	const l = new Float32Array(samples);
	const r = new Float32Array(samples);
	for (let at = 0; at < samples; at += BLOCK) {
		engine.renderBlock(l, r, at, Math.min(BLOCK, samples - at));
	}
	return { l, r };
}
