/** An orpheus stem job's patch, evaluated with the job's bindings in scope. */

import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { type EvaluatedPatch, evaluatePatch } from "auxlang/eval-patch";
import type { Program } from "auxlang/types";

import { notesToPattern } from "./notes-to-pattern";
import { type JobNote, jobSeed, type OrpheusJob, parseJob } from "./orpheus-job";
import { PatchParams } from "./patch-params";

export interface JobProgram {
	readonly job: OrpheusJob;
	readonly program: Program;
	/** Seconds the patch says it may ring on. */
	readonly ringing: number;
}

export function loadJob(jobPath: string, patchDir: string | undefined): JobProgram {
	const job = parseJob(readFileSync(jobPath, "utf8"));
	const source = readPatch(job.patch, patchDir);
	// Without the knobs: turning one must not re-roll the patch's noise.
	const seed = jobSeed(JSON.stringify({ ...job, params: undefined }));
	const params = new PatchParams(job.params);
	const { program, seedPinned } = evaluateJob(source, job, seed, params);
	if (seedPinned) {
		console.error("aux-render: note: patch pins its own seed; the job seed is ignored");
	}
	return { job, program, ringing: params.ringing };
}

export function readPatch(patch: string, patchDir: string | undefined): string {
	if (!patchDir) throw new Error("orpheus mode needs --patch-dir or $ORPHEUS_AUX_PATCH_DIR");
	const path = isAbsolute(patch) ? patch : join(patchDir, `${patch}.js`);
	try {
		return readFileSync(path, "utf8");
	} catch {
		throw new Error(`patch '${patch}' not found at ${path}`);
	}
}

/** `onPick` sees the notes each `notesWhere` in the patch selects. */
export function evaluateJob(
	source: string,
	job: OrpheusJob,
	seed: number,
	params: PatchParams,
	onPick: (notes: readonly JobNote[]) => void = () => {},
): EvaluatedPatch {
	const totalBeats = (job.duration_seconds * job.bpm) / 60;
	return evaluatePatch(source, {
		seed,
		extraScope: {
			job: Object.freeze(structuredClone(job)),
			param: params.param,
			rings: params.rings,
			notes: notesToPattern(job.notes, totalBeats),
			notesWhere: (pred: (n: JobNote) => boolean) => {
				const picked = job.notes.filter(pred);
				onPick(picked);
				return notesToPattern(picked, totalBeats);
			},
		},
	});
}
