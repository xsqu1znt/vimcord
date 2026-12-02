import { defineConfig } from "tsdown";

export default defineConfig({
    // `testing` is the `@vimcord/plugin-mongoose/testing` subpath.
    entry: { index: "src/index.ts", testing: "src/testing/index.ts" },
    format: ["esm"],
    target: "node20",
    outDir: "dist",
    fixedExtension: false,
    dts: { sourcemap: false },
    sourcemap: false,
    clean: true
});
