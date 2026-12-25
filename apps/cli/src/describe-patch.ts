/**
 * What a host can do with a patch: the knobs it declares, and for a kit, the
 * GM percussion keys it has a voice for. Found by evaluating it on a job that
 * has one note on every key.
 */

import { type PatchParam, PatchParams } from "./patch-params";
import { sameShape } from "./moving-params";
import { evaluateJob } from "./job-program";
import type { OrpheusJob } from "./orpheus-job";

export interface DescribedParam extends PatchParam {
	/** False for a knob that changes how the patch is built: it has no curve to follow (moving-params.ts). */
	readonly moves: boolean;
}

export interface PatchDescription {
	readonly params: readonly DescribedParam[];
	/** Pitches some `notesWhere` picks; null when the patch plays all its notes alike. */
	readonly keys: readonly number[] | null;
}

const LOWEST = 27;
const HIGHEST = 87;

export function describePatch(source: string, patch: string): PatchDescription {
	const job: OrpheusJob = {
		format: "orpheus-aux-stem",
		version: 1,
		sample_rate: 44100,
		bpm: 120,
		duration_seconds: 60,
		tail_seconds: 1,
		patch,
		is_drums: true,
		notes: Array.from({ length: HIGHEST - LOWEST + 1 }, (_, i) => ({
			start: i,
			dur: 0.5,
			pitch: LOWEST + i,
			vel: 1,
		})),
	};
	const params = new PatchParams();
	const picked = new Set<number>();
	let picks = false;
	evaluateJob(source, job, 1, params, (notes) => {
		picks = true;
		for (const n of notes) picked.add(n.pitch);
	});
	const at = (name: string, value: number) => evaluateJob(source, job, 1, new PatchParams({ [name]: value })).program;
	return {
		params: [...params.declared.values()].map((p) => ({
			...p,
			moves: sameShape(at(p.name, p.min), at(p.name, p.max)),
		})),
		keys: picks ? [...picked].sort((a, b) => a - b) : null,
	};
}
