/**
 * The orpheus stem-job contract (format "orpheus-aux-stem", version 1):
 * a host composition engine hands auxlang one stem's note events and gets a
 * WAV back. See the orpheus side's docs/AUX.md for the producing end.
 *
 * Times are in beats (quarter notes) at `bpm`; pitch is a MIDI note number
 * (GM percussion keys when `is_drums`); vel is 0..1.
 */

export interface JobNote {
	readonly start: number;
	readonly dur: number;
	readonly pitch: number;
	readonly vel: number;
}

export interface OrpheusJob {
	readonly format: "orpheus-aux-stem";
	readonly version: 1;
	readonly sample_rate: number;
	readonly bpm: number;
	readonly duration_seconds: number;
	readonly tail_seconds: number;
	readonly patch: string;
	readonly is_drums: boolean;
	readonly notes: readonly JobNote[];
	/** Values for the patch's knobs, by name (patch-params.ts). */
	readonly params?: Readonly<Record<string, number>>;
	/** Knobs that move: points [sample, value], in order, straight between them. */
	readonly curves?: Readonly<Record<string, readonly (readonly [number, number])[]>>;
}

export function parseJob(text: string): OrpheusJob {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (err) {
		throw new Error(`job is not valid JSON: ${(err as Error).message}`);
	}
	const job = raw as Partial<OrpheusJob>;
	if (job.format !== "orpheus-aux-stem") {
		throw new Error(`job.format must be "orpheus-aux-stem", got ${JSON.stringify(job.format)}`);
	}
	if (job.version !== 1) throw new Error(`unsupported job version ${job.version} (supported: 1)`);
	requireFiniteNumber(job.sample_rate, "sample_rate", 8000, 192000);
	requireFiniteNumber(job.bpm, "bpm", 20, 400);
	requireFiniteNumber(job.duration_seconds, "duration_seconds", 0.1, 3600);
	requireFiniteNumber(job.tail_seconds, "tail_seconds", 0, 60);
	if (typeof job.patch !== "string" || job.patch.length === 0) {
		throw new Error("job.patch must be a non-empty string");
	}
	if (!Array.isArray(job.notes)) throw new Error("job.notes must be an array");
	job.notes.forEach((n, i) => {
		requireFiniteNumber(n?.start, `notes[${i}].start`, 0, 1e6);
		requireFiniteNumber(n?.dur, `notes[${i}].dur`, 0, 1e6);
		requireFiniteNumber(n?.pitch, `notes[${i}].pitch`, 0, 127);
		requireFiniteNumber(n?.vel, `notes[${i}].vel`, 0, 1);
	});
	for (const [name, value] of Object.entries(job.params ?? {})) {
		requireFiniteNumber(value, `params.${name}`, -1e9, 1e9);
	}
	for (const [name, points] of Object.entries(job.curves ?? {})) {
		if (!Array.isArray(points) || points.length === 0) throw new Error(`job.curves.${name} must be a list of points`);
		points.forEach(([at, value], i) => {
			requireFiniteNumber(at, `curves.${name}[${i}][0]`, i === 0 ? 0 : (points[i - 1] as [number, number])[0] + 1e-9, 1e12);
			requireFiniteNumber(value, `curves.${name}[${i}][1]`, -1e9, 1e9);
		});
	}
	return job as OrpheusJob;
}

function requireFiniteNumber(v: unknown, name: string, lo: number, hi: number): void {
	if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) {
		throw new Error(`job.${name} must be a number in [${lo}, ${hi}], got ${JSON.stringify(v)}`);
	}
}

/**
 * The render seed, derived from the job bytes (FNV-1a, 32-bit): the same job
 * always renders the same take, and a changed job re-rolls any seeded
 * randomness a patch uses. A patch's own seed(n) still wins.
 */
export function jobSeed(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}
