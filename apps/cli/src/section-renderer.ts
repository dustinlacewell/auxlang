/**
 * Renders any stretch of a program without rendering what comes before it.
 *
 * An engine for the section starts `preroll` samples early with fresh voices
 * and its clocks set to that moment: patterns, tempo and lambda time read
 * exactly as in a full render, while oscillator phases, noise and the
 * echoes of notes older than the preroll do not. The host joins sections
 * with short crossfades. A section depends only on its own arguments, so
 * sections can render in any order and on any thread.
 */

import { getRegistry } from "auxlang/dsp/define";
import { reevalIdentities } from "auxlang/runtime/reeval-identities";
import type { EngineState, PNode, Program } from "auxlang/types";
import { type PreparedWasm, prepareWasm } from "auxlang/wasm/host/prepare-wasm";
import { WasmEngine } from "auxlang/wasm/host/wasm-engine";

/** The worklet's quantum, which the engine's own renders use. */
const BLOCK = 128;
/** Samples between moves of a moving knob: it takes steps this long. */
const STEP = 32;

export interface Section {
	/** First sample of the section. */
	readonly start: number;
	readonly frames: number;
	/** Samples rendered and thrown away before `start`, at least (see `ringing`). */
	readonly preroll: number;
}

export class SectionRenderer {
	private readonly prepared: PreparedWasm;
	private readonly module: WebAssembly.Module;
	private readonly fresh: EngineState;
	/** False when a clock's tempo is itself a signal: its position is only known by playing up to it. */
	private readonly seekable: boolean;

	constructor(
		private readonly program: Program,
		private readonly sampleRate: number,
		/** Seconds the patch may ring on: no section starts with less of a preroll. */
		private readonly ringing = 0,
		/** What to write in the live slots, by sample (moving-params.ts). */
		private readonly slots: readonly ((sample: number) => number)[] = [],
	) {
		const registry = getRegistry();
		// prepared as a re-eval of itself, so that a state can be loaded into it
		const { identities } = reevalIdentities(program.nodes);
		this.prepared = prepareWasm(program, sampleRate, registry, identities);
		this.module = new WebAssembly.Module(this.prepared.compiled.bytes);
		this.fresh = new WasmEngine(this.module, this.prepared).collectState();
		this.seekable = program.nodes.every((n) => n.module !== "clock" || barsPerSample(n, 1) !== null);
	}

	/** The section as interleaved stereo. */
	render({ start, frames, preroll }: Section): Float32Array {
		const from = this.seekable ? Math.max(0, start - Math.max(preroll, Math.ceil(this.ringing * this.sampleRate))) : 0;
		const engine = new WasmEngine(this.module, this.prepared);
		if (from > 0) engine.load(this.stateAt(from));

		const l = new Float32Array(BLOCK);
		const r = new Float32Array(BLOCK);
		// steps count from the song's start, so every section makes the same ones
		const size = this.slots.length > 0 ? STEP : BLOCK;
		const play = (at: number, end: number): number => {
			const n = Math.min(this.slots.length > 0 ? size - (at % size) : size, end - at);
			this.slots.forEach((value, i) => engine.writeSlot(i, value(at - (at % size))));
			engine.renderBlock(l, r, 0, n);
			return n;
		};
		for (let at = from; at < start; ) at += play(at, start);
		const out = new Float32Array(frames * 2);
		for (let at = 0; at < frames; ) {
			const n = play(start + at, start + frames);
			for (let i = 0; i < n; i++) {
				out[2 * (at + i)] = l[i] as number;
				out[2 * (at + i) + 1] = r[i] as number;
			}
			at += n;
		}
		return out;
	}

	/** Fresh voices at `sample`, with every clock where it would be by then. */
	private stateAt(sample: number): EngineState {
		const nodes = { ...this.fresh.nodes };
		this.program.nodes.forEach((node, i) => {
			if (node.module !== "clock") return;
			const { key } = this.prepared.facts.identities[i] as { key: string };
			const beatsPerBar = Number(node.config.beatsPerBar ?? 4);
			nodes[key] = (nodes[key] ?? []).map((state, lane) => {
				const pos = sample * (barsPerSample(node, this.sampleRate, lane) as number);
				return {
					...state,
					pos,
					lastBar: Math.floor(pos),
					lastBeat: Math.floor(pos * beatsPerBar),
				};
			});
		});
		return { ...this.fresh, nodes, sampleCount: sample };
	}
}

/** How far a clock moves each sample (library/lib/timing/clock.js); null unless its tempo is a constant. */
function barsPerSample(node: PNode, sampleRate: number, lane = 0): number | null {
	const bpm = node.lanes[lane]?.bpm;
	const beatsPerBar = Number(node.config.beatsPerBar ?? 4);
	if (bpm === undefined) return 120 / 60 / sampleRate / beatsPerBar; // the port's default
	return bpm.k === "c" ? bpm.v / 60 / sampleRate / beatsPerBar : null;
}
