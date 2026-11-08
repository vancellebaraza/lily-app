// Proves the mock backend is not shipped in a live build.
// It builds twice into temporary folders: once in live mode (the mock must be absent) and once in
// mock mode (the mock must be present, so we know the search works). Run: npm run check:live-bundle
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Strings that only exist in the mock code.
const MARKERS = ["lily_mock_session", "lily-demo-1234", "mock-csrf-", "mock-upload://", "lily_mock_payments", "lily_mock_ai", "lily_mock_jobs", "lily_mock_applications", "What we are looking for:", "__mock/ai-mode"];

function build(mode, dir) {
  rmSync(dir, { recursive: true, force: true });
  const result = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
    env: {
      ...process.env,
      NODE_OPTIONS: process.env.NODE_OPTIONS ?? "--max-old-space-size=2048",
      NEXT_PUBLIC_API_MODE: mode,
      NEXT_DIST_DIR: dir,
    },
    stdio: "inherit",
  });
  if (result.status !== 0) throw new Error(`The ${mode} build failed.`);
}

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "cache") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(js|mjs|cjs|html|json|rsc)$/.test(name)) yield path;
  }
}

function findMarkers(dir) {
  const found = new Set();
  for (const file of files(dir)) {
    const text = readFileSync(file, "utf8");
    for (const marker of MARKERS) if (text.includes(marker)) found.add(`${marker} in ${file}`);
  }
  return [...found];
}

const liveDir = ".next-check-live";
const mockDir = ".next-check-mock";
let failed = false;
// Next adds each build folder to tsconfig.json. Put the file back as it was when we are done.
const tsconfigBefore = readFileSync("tsconfig.json", "utf8");

try {
  build("mock", mockDir);
  if (findMarkers(mockDir).length === 0) {
    console.error("The check is broken: the mock build does not contain the mock markers.");
    failed = true;
  }

  build("live", liveDir);
  const leaks = findMarkers(liveDir);
  if (leaks.length > 0) {
    console.error("The live build contains mock code:\n" + leaks.join("\n"));
    failed = true;
  }
} finally {
  writeFileSync("tsconfig.json", tsconfigBefore);
  for (const dir of [liveDir, mockDir]) if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

if (failed) process.exit(1);
console.log("OK: the live build has no mock code, and the mock build does.");
