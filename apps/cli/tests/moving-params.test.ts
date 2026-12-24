import { evaluatePatch } from "auxlang/eval-patch";
import { describe, expect, it } from "vitest";
import { type Curve, moveParams, type Values } from "../src/moving-params";
import { PatchParams } from "../src/patch-params";
import { SectionRenderer } from "../src/section-renderer";

const SR = 44100;
const evaluator = (source: string) => (values: Values) =>
	evaluatePatch(source, { seed: 3, extraScope: { param: new PatchParams(values).param } }).program;

function play(source: string, curves: Record<string, Curve>, section = { start: 0, frames: SR, preroll: 0 }) {
	const { program, slots } = moveParams(evaluator(source), curves);
	return new SectionRenderer(program, SR, 0, slots).render(section);
}

const largest = (x: Float32Array) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
const apart = (a: Float32Array, b: Float32Array) => largest(a.map((v, i) => v - (b[i] as number)));

const BASS = `
tempo(120)
const s = seq("c2 e2 g2 c3")
const body = param("body", 0.4, 0, 4)
s.saw().lpf(param("brightness", 92, 40, 125), 0.3)
  .mul(s.gate.adsr(0.004, 0.09, 0.5, 0.1))
  .gain(0.1 * body + param("level", 0.2, 0, 1) * param("more", 1, 0, 2))
  .out()
`;

describe("a moving knob", () => {
	it("sounds like the knob itself while it stands still", () => {
		const values = { body: 1.5, brightness: 80, level: 0.5, more: 0.7 };
		const still = new SectionRenderer(evaluator(BASS)(values), SR).render({ start: 0, frames: SR, preroll: 0 });
		// curves that only move after the second that is rendered
		const curves = Object.fromEntries(
			Object.entries(values).map(([name, v]) => [name, [[0, v], [2 * SR, v], [3 * SR, v / 2]] as Curve]),
		);
		expect(largest(still)).toBeGreaterThan(0.05);
		expect(apart(play(BASS, curves), still)).toBeLessThan(1e-5);
	});

	it("moves", () => {
		const out = play(BASS, { body: [[0, 0], [SR, 4]], level: [[0, 0], [SR, 0.001]] });
		const [early, late] = [largest(out.slice(0, SR / 4)), largest(out.slice(-SR / 2))];
		expect(late).toBeGreaterThan(early * 3);
	});

	it("is in the same place in every section", () => {
		const curves: Record<string, Curve> = { level: [[0, 0], [2 * SR, 1]] };
		const patch = `tempo(120)\nseq("c3 ~ c3 ~").trig.kick().gain(param("level", 0.5, 0, 1)).out()`;
		const whole = play(patch, curves, { start: 0, frames: 2 * SR, preroll: 0 }).slice(2 * SR);
		const part = play(patch, curves, { start: SR, frames: SR, preroll: SR });
		expect(largest(part)).toBeGreaterThan(0.05);
		expect(apart(part, whole)).toBeLessThan(1e-5);
	});

	it("is refused when it changes how the patch is built", () => {
		const patch = `for (let i = 0; i < param("voices", 2, 1, 4); i++) sin(100 * (i + 1)).gain(0.1).out()`;
		expect(() => play(patch, { voices: [[0, 1], [SR, 4]] })).toThrow(/voices/);
	});
});
