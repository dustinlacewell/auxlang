/**
 * Lossless note-list -> pattern encoding.
 *
 * A job's notes carry arbitrary micro-timing (the host bakes swing and
 * humanization into the floats), so mini-notation is the wrong carrier.
 * Instead each note becomes an exact-rational `timecat` slot:
 *
 *   lane  := timecat(rest | note, ...) spanning the whole piece, slow(C)
 *   piece := stack(lanes), velocities as a `vel` record field per lane
 *
 * Overlapping notes (chords, sustains under movement) are split across
 * lanes by first-fit allocation, so within a lane events never overlap —
 * exactly the shape `seq` reads. One cycle is one bar (4 beats) under the
 * ambient clock, so a piece of B beats becomes ceil(B/4) cycles.
 */

import type { Pat } from "auxlang/pattern/ast";
import { pure, rest, slow, stack, timecat } from "auxlang/pattern/combinators";
import { P } from "auxlang/pattern/pat-class";
import { r, type R } from "auxlang/pattern/rational";
import { withRecord } from "auxlang/pattern/with-record";
import type { JobNote } from "./orpheus-job";

const BEATS_PER_BAR = 4;
/** Timing grid: exact micro-beats, denominator fixed so rationals stay small. */
const MICRO = 1_000_000;
const EPS = 1e-6;

function beats(x: number): R {
	return r(Math.round(x * MICRO), MICRO);
}

interface Lane {
	end: number; // beats; end of the last note placed
	notes: JobNote[];
}

/** First-fit voice allocation: notes of one lane never overlap. */
export function allocateLanes(notes: readonly JobNote[]): JobNote[][] {
	const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
	const lanes: Lane[] = [];
	for (const n of sorted) {
		if (n.dur <= EPS) continue;
		let lane = lanes.find((l) => l.end <= n.start + EPS);
		if (!lane) {
			lane = { end: 0, notes: [] };
			lanes.push(lane);
		}
		lane.notes.push(n);
		lane.end = n.start + n.dur;
	}
	return lanes.map((l) => l.notes);
}

function lanePattern(lane: readonly JobNote[], spanBeats: number): Pat {
	const noteSlots: (readonly [R, Pat])[] = [];
	const velSlots: (readonly [R, Pat])[] = [];
	let at = 0;
	for (const n of lane) {
		const start = Math.min(n.start, spanBeats);
		const dur = Math.min(n.dur, spanBeats - start);
		if (dur <= EPS) continue;
		if (start - at > EPS) {
			const gap = beats(start - at);
			noteSlots.push([gap, rest()]);
			velSlots.push([gap, rest()]);
		}
		const w = beats(dur);
		noteSlots.push([w, pure(n.pitch)]);
		velSlots.push([w, pure(n.vel)]);
		at = start + dur;
	}
	if (spanBeats - at > EPS) {
		const tail = beats(spanBeats - at);
		noteSlots.push([tail, rest()]);
		velSlots.push([tail, rest()]);
	}
	return withRecord({ vel: timecat(velSlots) }, timecat(noteSlots));
}

/**
 * Build the piece pattern. `totalBeats` sets the span; the pattern occupies
 * ceil(totalBeats / 4) cycles (bars) and is silent after the last note.
 */
export function notesToPattern(notes: readonly JobNote[], totalBeats: number): P {
	const cycles = Math.max(1, Math.ceil((totalBeats - EPS) / BEATS_PER_BAR));
	const span = cycles * BEATS_PER_BAR;
	const lanes = allocateLanes(notes);
	if (lanes.length === 0) {
		return new P(slow(cycles, withRecord({ vel: rest() }, rest())));
	}
	const parts = lanes.map((lane) => lanePattern(lane, span));
	const body = parts.length === 1 ? parts[0] : stack(parts);
	return new P(slow(cycles, body));
}
