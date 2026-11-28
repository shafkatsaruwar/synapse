/**
 * Project Simplicity — app mode resolution tests.
 * Run: npx tsx lib/app-mode-defaults.test.ts
 */
import { resolveAppMode } from "./app-mode-defaults";

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string) {
  if (cond) passed++;
  else {
    failed++;
    console.log("  FAIL:", msg);
  }
}

console.log("\n=== resolveAppMode ===");
assert(resolveAppMode(null) === "simple", "null → simple");
assert(resolveAppMode({}) === "simple", "empty → simple");
assert(resolveAppMode({ onboardingCompleted: true }) === "full", "legacy completed → full");
assert(resolveAppMode({ onboardingCompleted: true, appMode: "simple" }) === "simple", "explicit simple wins");
assert(resolveAppMode({ onboardingCompleted: true, appMode: "full" }) === "full", "explicit full wins");
assert(resolveAppMode({ appMode: "simple" }) === "simple", "new with simple");
assert(resolveAppMode({ appMode: "full" }) === "full", "new with full");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
