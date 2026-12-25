/**
 * End-to-end orpheus-mode checks, engine-level (no subprocess): a job's
 * notes reach the audio, velocities reach `s.vel`, and renders are
 * reproducible sample for sample.
 */

import { evaluatePatch } from "auxlang/eval-patch";
import { render } from "auxlang/runtime/render";
import { describe, expect, it } from "vitest";
import { notesToPattern } from "../src/notes-to-pattern";
import { jobSeed } from "../src/orpheus-job";
import type { JobNote } from "../src/orpheus-job";

const STEM_PATCH = `
tempo(bpmIn)
const s = seq(notes)
s.tri()
  .mul(s.gate.ar(0.002, 0.05))
  .mul(s.vel)
  .gain(0.5)
  .out()
`;

function renderStem(notes: readonly JobNote[], bpm: number, seconds: number) {
	const pattern = notesToPattern(notes, (seconds * bpm) / 60);
	const { program } = evaluatePatch(STEM_PATCH, {
		seed: 7,
		extraScope: { notes: pattern, bpmIn: bpm },
	});
	return render(program, seconds, 44100);
}

const NOTES: JobNote[] = [
	{ start: 0, dur: 0.9, pitch: 60, vel: 0.9 },
	{ start: 1, dur: 0.9, pitch: 64, vel: 0.5 },
	{ start: 2, dur: 1.9, pitch: 67, vel: 0.8 },
	{ start: 2, dur: 1.9, pitch: 55, vel: 0.8 }, // chord: second lane
];

const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);

describe("orpheus stem rendering", () => {
	it("produces audio where the notes are and silence after", () => {
		const { l } = renderStem(NOTES, 120, 4);
		const firstBeat = l.slice(0, 22050);
		expect(rms(firstBeat)).toBeGreaterThan(0.01);
		// beat 4 of the bar (3..4s at 120bpm = beats 6..8) is past all notes
		const tail = l.slice(Math.floor(3.2 * 44100));
		expect(rms(tail)).toBeLessThan(0.005);
	});

	it("velocity scales level", () => {
		const loud = renderStem([{ start: 0, dur: 1, pitch: 60, vel: 1 }], 120, 1);
		const quiet = renderStem([{ start: 0, dur: 1, pitch: 60, vel: 0.2 }], 120, 1);
		expect(rms(quiet.l)).toBeLessThan(rms(loud.l) * 0.4);
	});

	it("renders are reproducible sample for sample", () => {
		const a = renderStem(NOTES, 97.3, 3);
		const b = renderStem(NOTES, 97.3, 3);
		expect(Buffer.from(a.l.buffer).equals(Buffer.from(b.l.buffer))).toBe(true);
		expect(Buffer.from(a.r.buffer).equals(Buffer.from(b.r.buffer))).toBe(true);
	});

	it("jobSeed is a stable hash of the job text", () => {
		expect(jobSeed('{"a":1}')).toBe(jobSeed('{"a":1}'));
		expect(jobSeed('{"a":1}')).not.toBe(jobSeed('{"a":2}'));
	});
});
