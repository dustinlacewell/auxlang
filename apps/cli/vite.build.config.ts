import { resolve } from "node:path";
import { defineConfig } from "vite";

/**
 * Node build: one self-contained ESM bundle (engine source included) so the
 * CLI runs with a bare `node`, no loader and no install step beyond build.
 */
export default defineConfig({
	build: {
		target: "node20",
		outDir: "dist",
		emptyOutDir: true,
		minify: false,
		lib: {
			entry: resolve(__dirname, "src/main.ts"),
			formats: ["es"],
			fileName: () => "main.js",
		},
		rollupOptions: {
			external: [/^node:/],
		},
	},
});
