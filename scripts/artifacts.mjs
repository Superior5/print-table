import { mkdir, cp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
await mkdir("release", { recursive: true });
const zip = spawnSync(
  "/usr/bin/ditto",
  [
    "-c",
    "-k",
    "--sequesterRsrc",
    "--keepParent",
    "dist/extension",
    "release/journal-chrome-1.0.1.zip",
  ],
  { stdio: "inherit" },
);
if (zip.status) process.exit(zip.status);
await cp("README.md", "release/РУКОВОДСТВО.md");
const stage = "tmp/journal-source";
await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
for (const name of [
  "apps",
  "packages",
  "python",
  "scripts",
  "tests",
  "docs",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  ".gitignore",
  "README.md",
  "LICENSE",
])
  await cp(name, stage + "/" + name, {
    recursive: true,
    filter: (s) => !s.includes("__pycache__") && !s.endsWith(".pyc"),
  });
const sourceZip = spawnSync(
  "/usr/bin/ditto",
  [
    "-c",
    "-k",
    "--sequesterRsrc",
    "--keepParent",
    stage,
    "release/journal-source-1.0.1.zip",
  ],
  { stdio: "inherit" },
);
if (sourceZip.status) process.exit(sourceZip.status);

const names = (await readdir("release")).filter((x) => /\.(dmg|zip)$/.test(x));
const sums = [];
for (const name of names) {
  const bytes = await readFile("release/" + name);
  sums.push(createHash("sha256").update(bytes).digest("hex") + "  " + name);
}
await writeFile("release/SHA256SUMS.txt", sums.join("\n") + "\n");
