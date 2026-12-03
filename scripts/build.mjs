import { build } from "esbuild";
import { mkdir, copyFile, rm, cp } from "node:fs/promises";
await rm("dist", { recursive: true, force: true });
await Promise.all(
  ["dist/renderer", "dist/electron", "dist/extension"].map((p) =>
    mkdir(p, { recursive: true }),
  ),
);
await build({
  entryPoints: ["apps/desktop/src/main.tsx"],
  bundle: true,
  outfile: "dist/renderer/app.js",
  format: "esm",
  platform: "browser",
  loader: { ".css": "css" },
  minify: true,
});
await build({
  entryPoints: ["apps/desktop/electron/main.ts"],
  bundle: true,
  outfile: "dist/electron/main.cjs",
  format: "cjs",
  platform: "node",
  external: ["electron"],
});
await build({
  entryPoints: ["apps/desktop/electron/preload.ts"],
  bundle: true,
  outfile: "dist/electron/preload.cjs",
  format: "cjs",
  platform: "node",
  external: ["electron"],
});
await build({
  entryPoints: ["apps/extension/src/popup.tsx"],
  bundle: true,
  outfile: "dist/extension/popup.js",
  format: "iife",
  platform: "browser",
  minify: true,
});
await Promise.all(
  [
    ["apps/desktop/index.html", "dist/renderer/index.html"],
    [
      "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
      "dist/renderer/pdf.worker.min.mjs",
    ],
    ["apps/extension/popup.html", "dist/extension/popup.html"],
    ["apps/extension/manifest.json", "dist/extension/manifest.json"],
  ].map(([a, b]) => copyFile(a, b)),
);
await cp("apps/extension/icons", "dist/extension/icons", { recursive: true });
console.log("Собраны приложение и расширение: dist/");
