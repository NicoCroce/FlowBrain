import { describe, expect, it } from "vitest";
import { isInside, normalizeEol, relativePosix, samePath, toPosix } from "../src/paths.js";

describe("cross-platform paths (issue #1)", () => {
  it("toPosix turns backslashes into slashes and leaves POSIX paths alone", () => {
    expect(toPosix("C:\\work\\repo\\src\\index.ts")).toBe("C:/work/repo/src/index.ts");
    expect(toPosix("/home/u/repo/a.ts")).toBe("/home/u/repo/a.ts");
  });

  it("isInside accepts a Windows root with backslashes against a TypeScript path with slashes", () => {
    expect(isInside("C:/work/repo/src/index.ts", "C:\\work\\repo", { platform: "win32" })).toBe(true);
    expect(isInside("c:/work/repo/src/index.ts", "C:\\work\\repo", { platform: "win32" })).toBe(true);
    expect(isInside("C:/work/repo2/a.ts", "C:\\work\\repo", { platform: "win32" })).toBe(false);
    expect(isInside("C:\\work\\repo", "C:/work/repo/", { platform: "win32" })).toBe(false);
    expect(isInside("C:\\work\\repo", "C:/work/repo/", { platform: "win32", orEqual: true })).toBe(true);
  });

  it("isInside keeps case on POSIX", () => {
    expect(isInside("/home/u/repo/a.ts", "/home/u/repo", { platform: "linux" })).toBe(true);
    expect(isInside("/home/u/Repo/a.ts", "/home/u/repo", { platform: "linux" })).toBe(false);
    expect(isInside("/a.ts", "/", { platform: "linux" })).toBe(true);
  });

  it("samePath ignores separators, a trailing slash and, on Windows, case", () => {
    expect(samePath("C:\\work\\repo\\", "c:/work/repo", "win32")).toBe(true);
    expect(samePath("/work/repo/", "/work/repo", "darwin")).toBe(true);
    expect(samePath("/work/Repo", "/work/repo", "linux")).toBe(false);
  });

  it("relativePosix returns slash paths on both platforms", () => {
    expect(relativePosix("C:\\work\\repo", "C:/work/repo/src/a.ts", "win32")).toBe("src/a.ts");
    expect(relativePosix("/work/repo", "/work/repo/src/a.ts", "linux")).toBe("src/a.ts");
  });

  it("normalizeEol turns CRLF and lone CR into LF", () => {
    expect(normalizeEol("a\r\nb\rc\n")).toBe("a\nb\nc\n");
  });
});
