import { defineConfig } from "tsdown";

export default defineConfig({
    entry: ["src/index.ts"],
    format: ["esm"],
    target: "node20",
    outDir: "dist",
    fixedExtension: false,
    dts: { sourcemap: false },
    sourcemap: false,
    clean: true
});
