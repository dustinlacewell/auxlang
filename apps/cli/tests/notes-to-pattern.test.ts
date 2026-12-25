import { describe, expect, it } from "vitest";
import { allocateLanes, notesToPattern } from "../src/notes-to-pattern";
import type { JobNote } from "../src/orpheus-job";

const note = (start: number, dur: number, pitch: number, vel = 0.8): JobNote => ({
	start,
	dur,
	pitch,
	vel,
});

describe("allocateLanes", () => {
	it("keeps non-overlapping notes in one lane", () => {
		const lanes = allocateLanes([note(0, 1, 60), note(1, 1, 62), note(2, 1, 64)]);
		expect(lanes).toHaveLength(1);
		expect(lanes[0].map((n) => n.pitch)).toEqual([60, 62, 64]);
	});

	it("splits a chord across lanes", () => {
		const lanes = allocateLanes([note(0, 2, 60), note(0, 2, 64), note(0, 2, 67)]);
		expect(lanes).toHaveLength(3);
	});

	it("never overlaps within a lane", () => {
		const notes = [
			note(0, 4, 48),
			note(0, 1, 60),
			note(1, 1, 62),
			note(3.5, 1, 64),
			note(3.9, 2, 65),
		];
		for (const lane of allocateLanes(notes)) {
			for (let i = 1; i < lane.length; i++) {
				expect(lane[i].start + 1e-9).toBeGreaterThanOrEqual(
					lane[i - 1].start + lane[i - 1].dur - 1e-6,
				);
			}
		}
	});

	it("drops zero-length notes", () => {
		expect(allocateLanes([note(0, 0, 60)])).toHaveLength(0);
	});
});

describe("notesToPattern", () => {
	it("builds a silent pattern from no notes", () => {
		const p = notesToPattern([], 8);
		expect(p.ast.op).toBe("slow");
	});

	it("spans whole bars", () => {
		// 9 beats -> 3 bars (cycles)
		const p = notesToPattern([note(0, 1, 60)], 9);
		const slow = p.ast as { op: string; factor: { n: number; d: number } };
		expect(slow.op).toBe("slow");
		expect(slow.factor.n / slow.factor.d).toBe(3);
	});

	it("is deterministic data", () => {
		const notes = [note(0, 1.013, 60, 0.7), note(0.5, 0.25, 72, 0.4), note(0, 2, 48)];
		expect(JSON.stringify(notesToPattern(notes, 4).ast)).toEqual(
			JSON.stringify(notesToPattern(notes, 4).ast),
		);
	});
});
