/**
 * Knobs that move while a stem plays. A patch reads `param()` as a plain
 * number and may do any arithmetic with it, so there is no signal to follow
 * through its code. Instead the patch is evaluated at a few settings: the
 * constants of its program that differ are what the knobs control, and those
 * become live slots, which the renderer writes as it goes.
 *
 * A knob that changes more than constants (how many voices there are, say)
 * cannot move; `sameShape` tells.
 */

import type { PortSrc, Program } from "auxlang/types";

/** Points [sample, value], in order; straight lines between them. */
export type Curve = readonly (readonly [number, number])[];
export type Values = Readonly<Record<string, number>>;

export interface Moving {
	readonly program: Program;
	/** Each slot's value at a sample. */
	readonly slots: readonly ((sample: number) => number)[];
}

interface Port {
	readonly node: number;
	readonly lane: number;
	readonly name: string;
}

/** Settings tried per knob where the arithmetic is neither a sum nor a product, by how many knobs meet in it. */
const NODES = [0, 33, 9, 5];

export function moveParams(evaluate: (values: Values) => Program, curves: Readonly<Record<string, Curve>>): Moving {
	const names = Object.keys(curves).sort();
	if (names.length === 0) return { program: evaluate({}), slots: [] };
	const range = (name: string): [number, number] => {
		const values = (curves[name] as Curve).map(([, v]) => v);
		return [values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b))];
	};
	const ranges = Object.fromEntries(names.map((n) => [n, range(n)]));
	const middle = Object.fromEntries(names.map((n) => [n, mean(ranges[n] as [number, number])]));
	const base = evaluate(middle);
	if (base.liveSlots) throw new Error("a patch with live controls of its own cannot have moving knobs");

	// which knobs each constant listens to
	const touched = new Map<string, { port: Port; by: string[] }>();
	for (const name of names) {
		for (const end of ranges[name] as [number, number]) {
			const other = evaluate({ ...middle, [name]: end });
			if (!sameShape(base, other)) throw new Error(`the knob "${name}" changes how the patch is built, so it cannot move`);
			for (const port of constantsOf(base)) {
				if (at(base, port) === at(other, port)) continue;
				const key = `${port.node}/${port.lane}/${port.name}`;
				const entry = touched.get(key) ?? { port, by: [] };
				if (!entry.by.includes(name)) entry.by.push(name);
				touched.set(key, entry);
			}
		}
	}

	const slots: ((sample: number) => number)[] = [];
	const inits: number[] = [];
	const slotOf = new Map<string, number>(); // lanes that move alike share one
	const replaced = new Map<string, number>();
	const groups = new Map<string, { port: Port; by: string[] }[]>();
	for (const entry of touched.values()) {
		const key = entry.by.join("\n");
		groups.set(key, [...(groups.get(key) ?? []), entry]);
	}
	for (const group of groups.values()) {
		const by = (group[0] as { by: string[] }).by;
		const follow = by.map((n) => follower(curves[n] as Curve));
		const tables = tabulate(evaluate, base, middle, by.map((n) => [n, ranges[n] as [number, number]]), group.map((g) => g.port));
		group.forEach(({ port }, i) => {
			const table = tables[i] as Table;
			const key = JSON.stringify([by, table.values]);
			let slot = slotOf.get(key);
			if (slot === undefined) {
				slot = slots.length;
				slotOf.set(key, slot);
				slots.push((sample) => table.at(follow.map((f) => f(sample))));
				inits.push(at(base, port));
			}
			replaced.set(`${port.node}/${port.lane}/${port.name}`, slot);
		});
	}
	return {
		slots,
		program: {
			...base,
			nodes: base.nodes.map((node, n) => ({
				...node,
				lanes: node.lanes.map((lane, l) =>
					Object.fromEntries(
						Object.entries(lane).map(([name, src]): [string, PortSrc] => {
							const slot = replaced.get(`${n}/${l}/${name}`);
							return [name, slot === undefined ? src : { k: "s", slot }];
						}),
					),
				),
			})),
			liveSlots: inits.map((init, i) => ({ site: -1 - i, init })),
		},
	};
}

/** Whether two evaluations of a patch differ in nothing but constants. */
export function sameShape(a: Program, b: Program): boolean {
	return shapeOf(a) === shapeOf(b);
}

function shapeOf(program: Program): string {
	return JSON.stringify([
		program.outs,
		program.specs,
		program.nodes.map((n) => [
			n.module,
			n.width,
			n.config,
			n.groups,
			n.seed,
			n.lanes.map((lane) => Object.entries(lane).map(([name, src]) => [name, src.k === "c" ? "c" : src])),
		]),
	]);
}

function* constantsOf(program: Program): Generator<Port> {
	for (const [node, { lanes }] of program.nodes.entries()) {
		for (const [lane, ports] of lanes.entries()) {
			for (const [name, src] of Object.entries(ports)) if (src.k === "c") yield { node, lane, name };
		}
	}
}

function at(program: Program, { node, lane, name }: Port): number {
	const src = program.nodes[node]?.lanes[lane]?.[name];
	if (src?.k !== "c") throw new Error("not a constant");
	return src.v;
}

/** A constant as a function of the knobs it listens to: a grid, straight between its nodes. */
class Table {
	constructor(
		private readonly axes: readonly (readonly [string, readonly [number, number]])[],
		private readonly nodes: number,
		readonly values: readonly number[],
	) {}

	at(settings: readonly number[]): number {
		let values = this.values;
		// one knob at a time, each leaving a grid with a dimension less
		this.axes.forEach(([, [lo, hi]], k) => {
			const x = Math.min(1, Math.max(0, ((settings[k] as number) - lo) / (hi - lo))) * (this.nodes - 1);
			const i = Math.min(Math.floor(x), this.nodes - 2);
			const size = values.length / this.nodes;
			const [from, to] = [values.slice(i * size, (i + 1) * size), values.slice((i + 1) * size, (i + 2) * size)];
			values = from.map((v, j) => v + ((to[j] as number) - v) * (x - i));
		});
		return values[0] as number;
	}
}

function tabulate(
	evaluate: (values: Values) => Program,
	base: Program,
	middle: Values,
	axes: readonly (readonly [string, readonly [number, number]])[],
	ports: readonly Port[],
): Table[] {
	const fine = NODES[axes.length];
	if (fine === undefined) throw new Error(`more than three moving knobs meet in one place: ${axes.map(([n]) => n).join(", ")}`);
	const centre = axes.map(([name]) => middle[name] as number);
	for (const nodes of [2, fine]) {
		const columns: number[][] = ports.map(() => []);
		for (let i = 0; i < nodes ** axes.length; i++) {
			const values: Record<string, number> = { ...middle };
			axes.forEach(([name, [lo, hi]], k) => {
				const step = Math.floor(i / nodes ** (axes.length - 1 - k)) % nodes;
				values[name] = lo + ((hi - lo) * step) / (nodes - 1);
			});
			const program = evaluate(values);
			if (!sameShape(base, program)) throw new Error(`the knobs ${axes.map(([n]) => n).join(", ")} change how the patch is built, so they cannot move`);
			ports.forEach((port, p) => (columns[p] as number[]).push(at(program, port)));
		}
		const tables = columns.map((values) => new Table(axes, nodes, values));
		// corners are enough for a knob by itself, for sums and for products
		const exact = tables.every((table, p) => {
			const want = at(base, ports[p] as Port);
			return Math.abs(table.at(centre) - want) <= 1e-9 * Math.max(1, Math.abs(want));
		});
		if (exact || nodes === fine) return tables;
	}
	throw new Error("unreachable");
}

function follower(curve: Curve): (sample: number) => number {
	const [first, last] = [curve[0] as readonly [number, number], curve.at(-1) as readonly [number, number]];
	return (sample) => {
		if (sample <= first[0]) return first[1];
		if (sample >= last[0]) return last[1];
		let [lo, hi] = [0, curve.length - 1];
		while (hi - lo > 1) {
			const mid = (lo + hi) >> 1;
			if ((curve[mid] as readonly [number, number])[0] <= sample) lo = mid;
			else hi = mid;
		}
		const [[x0, y0], [x1, y1]] = [curve[lo], curve[hi]] as [readonly [number, number], readonly [number, number]];
		return y0 + ((y1 - y0) * (sample - x0)) / (x1 - x0);
	};
}

const mean = ([a, b]: readonly [number, number]) => (a + b) / 2;
