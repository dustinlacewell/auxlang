/**
 * `param(name, default, min, max, label?)`: a knob a patch offers its host.
 * In the patch it is a plain number: the job's value for that name, held to
 * the range, or else the default. The host learns about the knobs by asking
 * for a description of the patch (describe-patch.ts), so a patch is the only
 * place that says what can be turned on it.
 *
 * `rings(seconds)`: how long the patch may go on sounding by itself, for an
 * echo or a long release. A section then starts that much early, so that
 * what still rings from before it is there.
 */

export interface PatchParam {
	readonly name: string;
	readonly default: number;
	readonly min: number;
	readonly max: number;
	readonly label: string;
}

const MAX_RING = 60;

export class PatchParams {
	readonly declared = new Map<string, PatchParam>();
	/** The longest `rings` so far, in seconds. */
	ringing = 0;

	constructor(private readonly values: Readonly<Record<string, number>> = {}) {}

	readonly param = (
		name: string,
		fallback: number,
		min: number,
		max: number,
		label = name.replaceAll("_", " "),
	): number => {
		if (![fallback, min, max].every(Number.isFinite) || min >= max || fallback < min || fallback > max) {
			throw new Error(`param("${name}", ...): expected a default, min and max with min <= default <= max`);
		}
		this.declared.set(name, { name, default: fallback, min, max, label });
		const value = this.values[name];
		return value === undefined ? fallback : Math.min(max, Math.max(min, value));
	};

	readonly rings = (seconds: number): void => {
		if (!(seconds <= MAX_RING)) throw new Error(`rings(${seconds}): expected at most ${MAX_RING} s`);
		this.ringing = Math.max(this.ringing, seconds);
	};
}
