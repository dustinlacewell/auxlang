/**
 * aux-render — headless patch rendering.
 *
 * Generic mode:   aux-render <patch.js> [--seconds N] [--rate HZ] [--seed N] [-o out.wav]
 * Orpheus mode:   aux-render <job.json> <out.wav> [--patch-dir DIR]
 * Server mode:    aux-render --serve [--patch-dir DIR] [--threads N]   (serve.ts)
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

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { exit } from "node:process";

import { evaluatePatch } from "auxlang/eval-patch";
import type { Program } from "auxlang/types";

import { type JobProgram, loadJob } from "./job-program";
import { renderOffline, runVoiceWorker } from "./render-offline";
import { SectionRenderer } from "./section-renderer";
import { runSectionWorker, serve } from "./serve";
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
		if (a === "--serve" || a === "--version") flags.set(a.slice(2), "");
		else if (a.startsWith("--")) flags.set(a.slice(2), argv[++i] ?? "");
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
			"  aux-render --serve [--patch-dir DIR] [--threads N]   (sections of jobs, requested on stdin)",
			"  aux-render --version                   (a hash of this build)",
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

/** A hash of this bundle: a host keys its caches on it, so new code re-renders. */
function buildId(): string {
	const bundle = readFileSync(new URL(import.meta.url));
	return createHash("sha256").update(bundle).digest("hex").slice(0, 16);
}

async function renderOrpheus(
	jobPath: string,
	outPath: string,
	flags: Map<string, string>,
): Promise<void> {
	const { job, program, slots } = loadJob(jobPath, patchDir(flags));
	const seconds = job.duration_seconds + job.tail_seconds;
	const { l, r } =
		slots.length > 0
			? renderMoving(program, seconds, job.sample_rate, slots)
			: await renderOffline(program, seconds, job.sample_rate);
	writeFileSync(outPath, encodeWav24(l, r, job.sample_rate));
	console.error(
		`aux-render: ${basename(outPath)} <- patch '${job.patch}', ` +
			`${job.notes.length} notes, ${seconds.toFixed(2)}s @ ${job.sample_rate}Hz`,
	);
}

/** With moving knobs, which only the section renderer writes. */
function renderMoving(program: Program, seconds: number, rate: number, slots: JobProgram["slots"]) {
	const frames = Math.round(seconds * rate);
	const both = new SectionRenderer(program, rate, 0, slots).render({ start: 0, frames, preroll: 0 });
	return { l: both.filter((_, i) => i % 2 === 0), r: both.filter((_, i) => i % 2 === 1) };
}

function patchDir(flags: Map<string, string>): string | undefined {
	return flags.get("patch-dir") ?? process.env.ORPHEUS_AUX_PATCH_DIR;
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
	if (flags.has("version")) {
		console.log(buildId());
		return;
	}
	if (flags.has("serve")) {
		const threads = Number(flags.get("threads")) || undefined;
		serve(patchDir(flags), buildId(), threads);
		return;
	}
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

if (!runVoiceWorker() && !runSectionWorker()) await main();
