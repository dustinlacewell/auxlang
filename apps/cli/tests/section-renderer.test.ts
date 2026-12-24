import { evaluatePatch } from "auxlang/eval-patch";
import { render } from "auxlang/runtime/render";
import { describe, expect, it } from "vitest";
import { SectionRenderer } from "../src/section-renderer";

const SR = 44100;
const program = (source: string) => evaluatePatch(source, { seed: 5 }).program;

/** Kicks restart their oscillator on every hit, so a section can match a full render exactly. */
const KICKS = `
tempo(97.3)
const s = seq("c3 ~ c3 [c3 c3] ~ c3")
s.trig.kick().gain(0.5).out()
`;

function fullRender(source: string, seconds: number): Float32Array {
	const { l } = render(program(source), seconds, SR);
	return l;
}

const left = (section: Float32Array) => section.filter((_, i) => i % 2 === 0);

describe("rendering a section", () => {
	it("plays the same notes at the same samples as a full render", () => {
		const section = { start: 6 * SR, frames: 2 * SR, preroll: 3 * SR };
		const got = left(new SectionRenderer(program(KICKS), SR).render(section));
		const want = fullRender(KICKS, 8).subarray(6 * SR);
		expect(Math.max(...want.map(Math.abs))).toBeGreaterThan(0.1);
		let worst = 0;
		for (let i = 0; i < got.length; i++)
			worst = Math.max(worst, Math.abs((got[i] as number) - (want[i] as number)));
		expect(worst).toBeLessThan(1e-4);
	});

	it("does not depend on what was rendered before it", () => {
		const section = { start: 5 * SR, frames: SR, preroll: SR };
		const used = new SectionRenderer(program(KICKS), SR);
		used.render({ start: 0, frames: SR, preroll: 0 });
		const again = used.render(section);
		const alone = new SectionRenderer(program(KICKS), SR).render(section);
		expect(Buffer.from(again.buffer).equals(Buffer.from(alone.buffer))).toBe(true);
	});

	it("is a full render from the start", () => {
		const got = left(
			new SectionRenderer(program(KICKS), SR).render({ start: 0, frames: 2 * SR, preroll: SR }),
		);
		expect(Buffer.from(got.buffer).equals(Buffer.from(fullRender(KICKS, 2).buffer))).toBe(true);
	});

	it("plays up to the section when the tempo is a signal", () => {
		const source = `
const s = seq("c3 ~ c3 c3", clock(sin(0.3).scale(-1, 1, 80, 140)))
s.trig.kick().gain(0.5).out()
`;
		const section = { start: 3 * SR, frames: SR, preroll: 100 };
		const got = left(new SectionRenderer(program(source), SR).render(section));
		const want = fullRender(source, 4).slice(3 * SR);
		expect(Buffer.from(got.buffer).equals(Buffer.from(want.buffer))).toBe(true);
	});
});

describe("a patch that rings", () => {
	it("keeps an echo from before the preroll", () => {
		const source = `
tempo(60)
seq("<c3 ~ ~ ~ ~ ~ ~ ~>").trig.kick().delay(0.5, 0.8, 0.5).gain(0.5).out()
`;
		const section = { start: 6 * SR, frames: SR, preroll: SR };
		const want = fullRender(source, 7).subarray(6 * SR);
		const peak = Math.max(...want.map(Math.abs));
		expect(peak).toBeGreaterThan(0.005);
		const off = (ringing: number) => {
			const got = left(new SectionRenderer(program(source), SR, ringing).render(section));
			return Math.max(...got.map((x, i) => Math.abs(x - (want[i] as number)))) / peak;
		};
		expect(off(0)).toBeGreaterThan(0.5);
		expect(off(7)).toBeLessThan(0.001);
	});
});
