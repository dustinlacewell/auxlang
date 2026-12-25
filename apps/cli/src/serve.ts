/**
 * `aux-render --serve`: a long-lived renderer for a host that wants many
 * sections of many jobs, in an order it decides as it goes.
 *
 * One JSON object per line. On start, stdout gets {"protocol": 4, "build": "..."}.
 * Then for each request on stdin
 *
 *   {"id": 7, "job": "/abs/job.json", "start": 441000, "frames": 220500,
 *    "preroll": 220500, "out": "/abs/section.f32"}
 *
 * the section is written to `out` as raw interleaved little-endian f32
 * stereo, and stdout gets {"id": 7} or {"id": 7, "error": "..."}. For
 *
 *   {"id": 8, "describe": "patch-name"}
 *
 * it gets {"id": 8, "params": [...], "keys": [...]} (describe-patch.ts). Requests
 * run on a pool of threads and finish in any order. EOF on stdin ends it.
 */

import { writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { createInterface } from "node:readline";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

import { describePatch, type PatchDescription } from "./describe-patch";
import { loadJob, readPatch } from "./job-program";
import { type Section, SectionRenderer } from "./section-renderer";

export const PROTOCOL = 4;

interface SectionRequest extends Section {
	readonly id: number;
	readonly job: string;
	readonly out: string;
}

interface DescribeRequest {
	readonly id: number;
	readonly describe: string;
}

type Request = SectionRequest | DescribeRequest;

interface Reply extends Partial<PatchDescription> {
	readonly id: number;
	readonly error?: string;
}

/** `build` identifies this renderer (--version), for the host's cache keys. */
export function serve(patchDir: string | undefined, build: string, threads?: number): void {
	const waiting: Request[] = [];
	const idle: Worker[] = [];
	const send = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);
	const dispatch = () => {
		while (waiting.length > 0 && idle.length > 0) {
			(idle.pop() as Worker).postMessage(waiting.shift());
		}
	};
	const workers = Array.from({ length: threads ?? availableParallelism() }, () => {
		const worker = new Worker(new URL(import.meta.url), {
			workerData: { kind: "aux-section", patchDir },
		});
		worker.on("message", (reply: Reply | "up") => {
			if (reply !== "up") send(reply);
			idle.push(worker);
			dispatch();
		});
		// a worker answers for its own errors, so this is a bug or no memory
		worker.on("error", (err: unknown) => {
			console.error("aux-render: worker died:", err);
			process.exit(1);
		});
		return worker;
	});
	const input = createInterface({ input: process.stdin });
	input.on("line", (line) => {
		if (line.trim() === "") return;
		waiting.push(JSON.parse(line) as Request);
		dispatch();
	});
	input.on("close", () => {
		for (const worker of workers) worker.terminate();
	});
	send({ protocol: PROTOCOL, build });
}

/**
 * Collect garbage after this many sections. A finished section leaves a
 * WebAssembly memory of several MB, which V8 hardly counts as pressure: left
 * alone, the pool grows to many GB.
 */
const COLLECT_EVERY = 8;

/** V8's own collector, which is otherwise only exposed by a command line flag. */
function exposedGc(): () => void {
	setFlagsFromString("--expose-gc");
	return runInNewContext("gc") as () => void;
}

/** Programs kept ready per thread: a few stems of the song being worked on. */
const KEEP = 4;

/** In a section worker: serve requests and return true. Elsewhere: false. */
export function runSectionWorker(): boolean {
	if (isMainThread || workerData?.kind !== "aux-section") return false;
	const ready = new Map<string, SectionRenderer>();
	const collect = exposedGc();
	let served = 0;
	const rendererFor = (jobPath: string): SectionRenderer => {
		let renderer = ready.get(jobPath);
		if (renderer === undefined) {
			const { job, program, ringing, slots } = loadJob(jobPath, workerData.patchDir);
			renderer = new SectionRenderer(program, job.sample_rate, ringing, slots);
		}
		ready.delete(jobPath); // re-inserted last: the map's order is least recent first
		ready.set(jobPath, renderer);
		if (ready.size > KEEP) ready.delete(ready.keys().next().value as string);
		return renderer;
	};
	parentPort?.on("message", (request: Request) => {
		const { id } = request;
		try {
			if ("describe" in request) {
				const source = readPatch(request.describe, workerData.patchDir);
				parentPort?.postMessage({ id, ...describePatch(source, request.describe) });
				return;
			}
			writeFileSync(request.out, rendererFor(request.job).render(request));
			parentPort?.postMessage({ id });
		} catch (err) {
			parentPort?.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
		}
		if (++served % COLLECT_EVERY === 0) collect();
	});
	parentPort?.postMessage("up");
	return true;
}
