/** An orpheus stem job's patch, evaluated with the job's bindings in scope. */

import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { evaluatePatch } from "auxlang/eval-patch";
import type { Program } from "auxlang/types";

import { notesToPattern } from "./notes-to-pattern";
import { type JobNote, jobSeed, type OrpheusJob, parseJob } from "./orpheus-job";

export interface JobProgram {
	readonly job: OrpheusJob;
	readonly program: Program;
}

export function loadJob(jobPath: string, patchDir: string | undefined): JobProgram {
	const text = readFileSync(jobPath, "utf8");
	const job = parseJob(text);
	if (!patchDir) throw new Error("orpheus mode needs --patch-dir or $ORPHEUS_AUX_PATCH_DIR");
	const patchPath = isAbsolute(job.patch) ? job.patch : join(patchDir, `${job.patch}.js`);
	let source: string;
	try {
		source = readFileSync(patchPath, "utf8");
	} catch {
		throw new Error(`patch '${job.patch}' not found at ${patchPath}`);
	}

	const totalBeats = (job.duration_seconds * job.bpm) / 60;
	const { program, seedPinned } = evaluatePatch(source, {
		seed: jobSeed(text),
		extraScope: {
			job: Object.freeze(structuredClone(job)),
			notes: notesToPattern(job.notes, totalBeats),
			notesWhere: (pred: (n: JobNote) => boolean) =>
				notesToPattern(job.notes.filter(pred), totalBeats),
		},
	});
	if (seedPinned) {
		console.error("aux-render: note: patch pins its own seed; the job seed is ignored");
	}
	return { job, program };
}
