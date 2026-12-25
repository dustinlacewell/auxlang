import { evaluatePatch } from "auxlang/eval-patch";
import { render } from "auxlang/runtime/render";
import { describe, expect, it } from "vitest";
import { renderOffline } from "../src/render-offline";
import { splitVoices } from "../src/split-voices";

/** Two voices that both draw seeded noise and look alike, plus one with feedback. */
const KIT = `
tempo(120)
const a = seq("c3 c3 c3 c3")
a.trig.hihat(0.05).gain(0.4).out()
const b = seq("c3 ~ c3 ~")
b.trig.hihat(0.05).gain(0.4).out()
seq("c2 e2").saw().lpf(80, 0.2).delay(0.1, 0.4, 0.3).gain(0.3).out()
`;

const program = (source: string) => evaluatePatch(source, { seed: 5 }).program;

describe("splitting a patch into voices", () => {
	it("makes one program per out, whose renders sum to the whole", () => {
		const whole = program(KIT);
		const voices = splitVoices(whole);
		expect(voices).toHaveLength(3);
		const parts = voices.map((v) => render(v, 2, 44100));
		const full = render(whole, 2, 44100);
		let worst = 0;
		for (let i = 0; i < full.l.length; i++) {
			const sum = parts.reduce((acc, p) => acc + (p.l[i] as number), 0);
			worst = Math.max(worst, Math.abs(sum - (full.l[i] as number)));
		}
		expect(Math.max(...full.l.map(Math.abs))).toBeGreaterThan(0.01);
		expect(worst).toBeLessThan(2 ** -23);
	});

	it("leaves a single-out patch whole, and renders it exactly as the interpreter", async () => {
		const whole = program(`tempo(120)\nseq("c3 e3").saw().lpf(80).gain(0.3).out()`);
		expect(splitVoices(whole)).toEqual([whole]);
		const fast = await renderOffline(whole, 2, 44100);
		const reference = render(whole, 2, 44100);
		expect(Buffer.from(fast.l.buffer).equals(Buffer.from(reference.l.buffer))).toBe(true);
		expect(Buffer.from(fast.r.buffer).equals(Buffer.from(reference.r.buffer))).toBe(true);
	});
});
