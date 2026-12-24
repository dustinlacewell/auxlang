/**
 * Minimal RIFF/WAVE writer: stereo 24-bit PCM. Pure function of its inputs,
 * so renders are byte-reproducible.
 */

export function encodeWav24(l: Float32Array, r: Float32Array, sampleRate: number): Uint8Array {
	const frames = Math.min(l.length, r.length);
	const bytesPerFrame = 6; // 2ch x 24-bit
	const dataSize = frames * bytesPerFrame;
	const buf = new Uint8Array(44 + dataSize);
	const view = new DataView(buf.buffer);

	const ascii = (at: number, s: string) => {
		for (let i = 0; i < s.length; i++) buf[at + i] = s.charCodeAt(i);
	};
	ascii(0, "RIFF");
	view.setUint32(4, 36 + dataSize, true);
	ascii(8, "WAVE");
	ascii(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, 2, true); // stereo
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * bytesPerFrame, true);
	view.setUint16(32, bytesPerFrame, true);
	view.setUint16(34, 24, true);
	ascii(36, "data");
	view.setUint32(40, dataSize, true);

	let at = 44;
	for (let i = 0; i < frames; i++) {
		at = putSample(buf, at, l[i] as number);
		at = putSample(buf, at, r[i] as number);
	}
	return buf;
}

const MAX = (1 << 23) - 1;

/** One little-endian 24-bit sample at `at`; returns the next position. */
function putSample(buf: Uint8Array, at: number, x: number): number {
	const v = Math.round((x > 1 ? 1 : x < -1 ? -1 : x) * MAX);
	buf[at] = v & 0xff;
	buf[at + 1] = (v >> 8) & 0xff;
	buf[at + 2] = (v >> 16) & 0xff;
	return at + 3;
}
