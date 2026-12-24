/**
 * aux-render — headless patch rendering.
 *
 * Generic mode:   aux-render <patch.js> [--seconds N] [--rate HZ] [--seed N] [-o out.wav]
 * Orpheus mode:   aux-render <job.json> <out.wav> [--patch-dir DIR]
 *
 * Orpheus mode implements the "orpheus-aux-stem" contract: the job carries
 * bpm, duration and a note list; the named patch (from --patch-dir or
 * $ORPHEUS_AUX_PATCH_DIR) is evaluated with three extra bindings:
 *
 *   job         the parsed job (frozen)
 *   notes       the note list as a pattern (poly lanes, `vel` record field)
 *   notesWhere  (n => boolean) -> a sub-pattern of the matching notes
 *
 * A typical stem patch:
 *
 *   tempo(job.bpm)
 *   const s = seq(notes)
 *   s.saw().lpf(90, 0.2)
 *     .mul(s.gate.adsr(0.004, 0.08, 0.6, 0.2)).mul(s.vel)
 *     .gain(0.5).out()
 *
 * Rendering runs the WASM engine (bit-identical to the interpreter) offline; identical
 * inputs give byte-identical WAVs.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { exit } from "node:process";

import { evaluatePatch } from "auxlang/eval-patch";

import { notesToPattern } from "./notes-to-pattern";
import { jobSeed, parseJob } from "./orpheus-job";
import { renderOffline, runVoiceWorker } from "./render-offline";
import { encodeWav24 } from "./wav";

interface Args {
	readonly positional: string[];
	readonly flags: Map<string, string>;
}

function parseArgs(argv: string[]): Args {
	const positional: string[] = [];
	const flags = new Map<string, string>();
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--help" || a === "-h") {
			usage();
			exit(0);
		}
		if (a.startsWith("--")) flags.set(a.slice(2), argv[++i] ?? "");
		else if (a === "-o") flags.set("out", argv[++i] ?? "");
		else positional.push(a);
	}
	return { positional, flags };
}

function usage(): void {
	console.log(
		[
			"aux-render — headless auxlang rendering",
			"",
			"  aux-render <patch.js> [--seconds N] [--rate HZ] [--seed N] [-o out.wav]",
			"  aux-render <job.json> <out.wav> [--patch-dir DIR]   (orpheus-aux-stem jobs)",
			"",
			"Orpheus mode reads the patch named by the job from --patch-dir or",
			"$ORPHEUS_AUX_PATCH_DIR and binds `job`, `notes` and `notesWhere`",
			"into the patch scope.",
		].join("\n"),
	);
}

function fail(message: string): never {
	console.error(`aux-render: ${message}`);
	exit(1);
}

async function renderOrpheus(
	jobPath: string,
	outPath: string,
	flags: Map<string, string>,
): Promise<void> {
	const text = readFileSync(jobPath, "utf8");
	const job = parseJob(text);

	const dir = flags.get("patch-dir") ?? process.env.ORPHEUS_AUX_PATCH_DIR;
	if (!dir) fail("orpheus mode needs --patch-dir or $ORPHEUS_AUX_PATCH_DIR");
	const patchPath = isAbsolute(job.patch) ? job.patch : join(dir, `${job.patch}.js`);
	let source: string;
	try {
		source = readFileSync(patchPath, "utf8");
	} catch {
		fail(`patch '${job.patch}' not found at ${patchPath}`);
	}

	const totalBeats = (job.duration_seconds * job.bpm) / 60;
	const notes = notesToPattern(job.notes, totalBeats);
	const notesWhere = (pred: (n: (typeof job.notes)[number]) => boolean) =>
		notesToPattern(job.notes.filter(pred), totalBeats);

	const { program, seedPinned } = evaluatePatch(source, {
		seed: jobSeed(text),
		extraScope: {
			job: Object.freeze(structuredClone(job)),
			notes,
			notesWhere,
		},
	});
	if (seedPinned) {
		console.error(`aux-render: note: patch pins its own seed; the job seed is ignored`);
	}

	const seconds = job.duration_seconds + job.tail_seconds;
	const { l, r } = await renderOffline(program, seconds, job.sample_rate);
	writeFileSync(outPath, encodeWav24(l, r, job.sample_rate));
	console.error(
		`aux-render: ${basename(outPath)} <- patch '${job.patch}', ` +
			`${job.notes.length} notes, ${seconds.toFixed(2)}s @ ${job.sample_rate}Hz`,
	);
}

async function renderGeneric(patchPath: string, flags: Map<string, string>): Promise<void> {
	const source = readFileSync(patchPath, "utf8");
	const seconds = Number(flags.get("seconds") ?? 10);
	const rate = Number(flags.get("rate") ?? 44100);
	const seed = flags.has("seed") ? Number(flags.get("seed")) : 1;
	if (!Number.isFinite(seconds) || seconds <= 0) fail("--seconds must be a positive number");
	if (!Number.isFinite(rate) || rate < 8000) fail("--rate must be a sample rate in Hz");

	const { program } = evaluatePatch(source, { seed });
	const { l, r } = await renderOffline(program, seconds, rate);
	const out = flags.get("out") ?? patchPath.replace(/\.[^.]+$/, "") + ".wav";
	writeFileSync(out, encodeWav24(l, r, rate));
	console.error(`aux-render: ${out} (${seconds}s @ ${rate}Hz, seed ${seed})`);
}

async function main(): Promise<void> {
	const { positional, flags } = parseArgs(process.argv.slice(2));
	if (positional.length === 0) {
		usage();
		exit(1);
	}
	try {
		if (positional[0].endsWith(".json")) {
			if (positional.length !== 2) fail("orpheus mode: aux-render <job.json> <out.wav>");
			await renderOrpheus(resolve(positional[0]), resolve(positional[1]), flags);
		} else {
			await renderGeneric(resolve(positional[0]), flags);
		}
	} catch (err) {
		fail(err instanceof Error ? (err.stack ?? err.message) : String(err));
	}
}

if (!runVoiceWorker()) await main();
