/**
 * `param(name, default, min, max, label?)`: a knob a patch offers its host.
 * In the patch it is a plain number: the job's value for that name, held to
 * the range, or else the default. The host learns about the knobs by asking
 * for a description of the patch (describe-patch.ts), so a patch is the only
 * place that says what can be turned on it.
 */

export interface PatchParam {
	readonly name: string;
	readonly default: number;
	readonly min: number;
	readonly max: number;
	readonly label: string;
}

export class PatchParams {
	readonly declared = new Map<string, PatchParam>();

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
}
