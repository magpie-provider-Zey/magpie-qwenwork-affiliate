#!/usr/bin/env node
// Test guard: refuse an empty test run (node --test exits 0 when it finds 0 tests),
// then run every tests/*.test.mjs explicitly so a missing tests/ directory fails loudly.
//
//   node scripts/test-guard.mjs [plugin-root]
//
// Set MAGPIE_TEST_GUARD_ONLY=1 to only validate that tests exist (used by tests/static.test.mjs).
import { readdirSync, existsSync, readFileSync, statSync } from "node:fs"
import { join, resolve, relative } from "node:path"
import { spawnSync } from "node:child_process"

const root = resolve(process.argv[2] ?? process.env.MAGPIE_TEST_DIR ?? ".")
const testsDir = join(root, "tests")

function walk(dir, out = []) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile() && /\.test\.mjs$/.test(entry.name)) out.push(full)
  }
  return out
}

if (!existsSync(testsDir) || !statSync(testsDir).isDirectory()) {
  console.error(`test-guard: tests directory missing under ${root}; refusing an empty test run.`)
  process.exit(1)
}

const files = walk(testsDir).sort()
let declared = 0
for (const file of files) {
  const source = readFileSync(file, "utf8")
  // Count test("...") / test(`...`) / it("...") declarations; ignore `test.skip`-only files having none.
  const matches = source.match(/\b(?:test|it)\s*\(\s*["'`]/g)
  declared += matches ? matches.length : 0
}

if (files.length === 0 || declared === 0) {
  console.error(`test-guard: found ${files.length} test file(s) but ${declared} test declarations under ${testsDir}; refusing an empty test run.`)
  process.exit(1)
}

console.log(`test-guard: ${relative(root, testsDir) || "tests"} -> ${files.length} file(s), ${declared} declared test(s)`)
if (process.env.MAGPIE_TEST_GUARD_ONLY === "1") process.exit(0)

const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit", cwd: root })
if (result.error) {
  console.error(`test-guard: failed to launch node --test: ${result.error.message}`)
  process.exit(1)
}
process.exit(typeof result.status === "number" ? result.status : 1)
