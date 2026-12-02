import { defineConfig } from "tsdown";

export default defineConfig({
    // One build, so `testing` shares chunks with `index` and the internal seams it drives exist once.
    entry: { index: "src/index.ts", testing: "src/testing/index.ts" },
    format: ["esm"],
    target: "node20",
    outDir: "dist",
    fixedExtension: false,
    dts: { sourcemap: false },
    sourcemap: false,
    clean: true
});
