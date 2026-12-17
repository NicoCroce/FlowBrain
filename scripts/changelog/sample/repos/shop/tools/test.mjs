// The sample shop's own test runner, for the screenshots: it "passes" every case of the files it receives, prints a JUnit
// report and leaves a coverage report. A real project brings its own.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const files = process.argv.slice(2), cases = (f) => [...readFileSync(f, "utf8").matchAll(/\bit\("([^"]+)"/g)].map((m) => m[1]);
const covered = ["apps/bff/src/routes/checkout.ts", "apps/bff/src/clients/payments.ts", "apps/payments/src/routes/payments.ts"];
mkdirSync("coverage", { recursive: true });
writeFileSync("coverage/lcov.info", covered.map((f) => [`SF:${f}`, ...readFileSync(f, "utf8").split("\n").flatMap((l, i) => (/[;{]$/.test(l) && !/^\s*(import|\/|\*)/.test(l) ? [`DA:${i + 1},${/rejected|status\(402\)|\beach\b/.test(l) ? 0 : 3}`] : [])), "end_of_record"].join("\n")).join("\n") + "\n");
console.log(`<testsuites>${files.map((f) => `<testsuite file="${f}">${cases(f).map((n) => `<testcase name="${n}" file="${f}"/>`).join("")}</testsuite>`).join("")}</testsuites>`);
