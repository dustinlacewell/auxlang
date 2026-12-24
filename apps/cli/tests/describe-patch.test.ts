import { describe, expect, it } from "vitest";
import { describePatch } from "../src/describe-patch";
import { PatchParams } from "../src/patch-params";

const KIT = `
tempo(job.bpm)
const kicks = seq(notesWhere((n) => n.pitch === 36))
kicks.trig.kick(hz(param("pitch", 44, 20, 120)), 5, param("decay", 0.6, 0.05, 2, "length")).out()
const hats = seq(notesWhere((n) => n.pitch === 42 || n.pitch === 44))
hats.trig.hihat(0.05).out()
`;

describe("patch knobs", () => {
	it("describes a kit's knobs and the keys it plays", () => {
		expect(describePatch(KIT, "kit")).toEqual({
			params: [
				{ name: "pitch", default: 44, min: 20, max: 120, label: "pitch", moves: true },
				{ name: "decay", default: 0.6, min: 0.05, max: 2, label: "length", moves: true },
			],
			keys: [36, 42, 44],
		});
	});

	it("has no key list for a patch that plays every note alike", () => {
		expect(describePatch("tempo(job.bpm)\nseq(notes).saw().out()", "saw").keys).toBeNull();
	});

	it("takes the job's value, held to the range, or the default", () => {
		const { param } = new PatchParams({ a: 5, b: 500 });
		expect(param("a", 1, 0, 10)).toBe(5);
		expect(param("b", 1, 0, 10)).toBe(10);
		expect(param("c", 1, 0, 10)).toBe(1);
	});

	it("rejects a default outside its range", () => {
		expect(() => new PatchParams().param("x", 20, 0, 10)).toThrow(/min <= default <= max/);
	});
});
