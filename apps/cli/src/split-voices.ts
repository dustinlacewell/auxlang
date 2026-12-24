/**
 * Split a program into independent voices, one per `.out()`, so they can
 * render on separate threads. A voice is an out node plus everything it
 * reads, feedback edges included; the engine only ever sums outs, so the
 * voices' renders add up to the program's.
 *
 * Every node is pinned to the migration key it has in the whole program:
 * its random streams are seeded from that key, and a key can otherwise
 * depend on nodes that the split removes.
 */

import type { PNode, PortSrc, Program } from "auxlang/types";
import { migrationKeys } from "auxlang/runtime/state-keys";

/** Nodes shared by voices render once per voice; past this much repeated work, don't split. */
const MAX_DUPLICATION = 1.5;

/** The voices, or the program alone when splitting it would not pay. */
export function splitVoices(program: Program): Program[] {
	const { nodes, outs } = program;
	if (outs.length < 2) return [program];
	const members = outs.map((out) => upstreamOf(nodes, out));
	const total = members.reduce((sum, m) => sum + m.length, 0);
	if (total > nodes.length * MAX_DUPLICATION) return [program];

	const keys = migrationKeys(nodes, new Map());
	return members.map((indices, v) => {
		const renumbered = new Map(indices.map((old, i) => [old, i]));
		return {
			...program,
			nodes: indices.map((old) => ({
				...remap(nodes[old] as PNode, renumbered),
				pin: keys[old] as string,
			})),
			outs: [renumbered.get(outs[v] as number) as number],
		};
	});
}

/** `out` and all nodes it reads, in program order (which stays topological). */
function upstreamOf(nodes: readonly PNode[], out: number): number[] {
	const seen = new Set([out]);
	const queue = [out];
	for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
		for (const lane of (nodes[at] as PNode).lanes) {
			for (const src of Object.values(lane)) {
				if ((src.k === "n" || src.k === "z") && !seen.has(src.node)) {
					seen.add(src.node);
					queue.push(src.node);
				}
			}
		}
	}
	return [...seen].sort((a, b) => a - b);
}

function remap(node: PNode, renumbered: ReadonlyMap<number, number>): PNode {
	const source = (src: PortSrc): PortSrc =>
		src.k === "n" || src.k === "z"
			? { ...src, node: renumbered.get(src.node) as number }
			: src;
	return {
		...node,
		lanes: node.lanes.map((lane) =>
			Object.fromEntries(Object.entries(lane).map(([port, src]) => [port, source(src)])),
		),
	};
}
