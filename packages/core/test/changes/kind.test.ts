import { describe, expect, it } from "vitest";
import { sameTest } from "../../src/changes/altered.js";
import { fileKind } from "../../src/changes/kind.js";

describe("what a file of a change is for", () => {
  it("the product's code, its tests and the rest, in any stack", () => {
    for (const f of ["src/pay.ts", "app/Http/PayController.php", "pay/views.py", "ui/Card.vue", "styles/main.scss", "db/2026_add.sql", "cmd/main.go"]) expect(fileKind(f), f).toBe("product");
    for (const f of ["src/pay.spec.ts", "tests/test_pay.py", "src/__snapshots__/a.snap", "e2e/login.ts"]) expect(fileKind(f), f).toBe("test");
    for (const f of ["pnpm-lock.yaml", "package.json", "README.md", "logo.png", "vite.config.ts", ".eslintrc.js", ".github/x.js", "tsconfig.tsbuildinfo", "vendor/lib/a.php", "dist/app.js", "types/env.d.ts", "Dockerfile"]) expect(fileKind(f), f).toBe("other");
  });
});

describe("the name a runner gives a test", () => {
  it("is that of the index, also where a test is a function", () => {
    for (const [given, name] of [["Cart adds prices", "adds prices"], ["addsTwoPrices", "adds two prices"], ["addsTwoPrices(int)[1]", "adds two prices"], ["test_adds_two_prices[1-2]", "adds two prices"], ["testAddsTwoPrices", "adds two prices"], ["TestAddsTwoPrices/with_discount", "adds two prices"]] as const) expect(sameTest(given, name), given).toBe(true);
    for (const [given, name] of [["addsPrices", "adds two prices"], ["adds prices (slow)", "adds"], ["", "adds"]] as const) expect(sameTest(given, name), given).toBe(false);
  });
});
