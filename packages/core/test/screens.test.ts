import { describe, expect, it } from "vitest";
import { screensGraph, screenForPath, type FileStructure } from "../src/index.js";

const fileStructure = (invokes: FileStructure["invokes"], imports: string[] = []): FileStructure => ({ symbols: [], imports: imports, invokes: invokes });

describe("screens and navigation", () => {
  it("a path leads to the screen equal or with parameters, the most specific one", () => {
    const ps = [{ path: "/perfil/{id}" }, { path: "/perfil/editar" }, { path: "/" }];
    expect(screenForPath("/perfil/editar", ps)?.path).toBe("/perfil/editar");
    expect(screenForPath("/perfil/{param}", ps)?.path).toBe("/perfil/{id}");
    expect(screenForPath("/otra", ps)).toBeNull();
  });

  it("navigates_to comes from what the screen calls or draws and from the data it imports; layouts stay apart", () => {
    const structure = new Map<string, FileStructure>([
      ["repo-w:src/Login.tsx", fileStructure([{ from: "Login", file: "src/Form.tsx", symbol: "Form", line: 3 }], ["src/menu.ts"])],
      ["repo-w:src/Form.tsx", fileStructure([])],
      ["repo-w:src/menu.ts", fileStructure([])],
      ["repo-w:src/Shell.tsx", fileStructure([])],
    ]);
    const screens = [
      { package: "", path: "/login", file: "src/router.tsx", line: 5, component: { file: "src/Login.tsx", symbol: "Login" }, wrappedIn: [{ file: "src/Shell.tsx", symbol: "Shell" }] },
      { package: "", path: "/", file: "src/router.tsx", line: 6, component: { file: "src/Home.tsx", symbol: "Home" }, wrappedIn: [] },
      { package: "", path: "/ayuda", file: "src/router.tsx", line: 7, component: { file: "src/Ayuda.tsx", symbol: "Ayuda" }, wrappedIn: [] },
    ];
    const navigations = [
      { package: "", file: "src/Form.tsx", line: 9, from: "Form", path: "/", type: "navigate" as const },
      { package: "", file: "src/menu.ts", line: 2, from: null, path: "/ayuda", type: "link" as const },
      { package: "", file: "src/Shell.tsx", line: 4, from: "Shell", path: "/ayuda", type: "link" as const },
      { package: "", file: "src/Otro.tsx", line: 1, from: "Otro", path: "/login", type: "navigate" as const },
    ];
    const g = screensGraph("repo-w", screens, navigations, structure, () => "svc-w");
    expect(g.edges.map((a) => `${a.from} → ${a.to} ${a.evidence}`)).toEqual([
      "svc-w:screen:/login → svc-w:screen:/ repo-w:src/Form.tsx#L9",
      "svc-w:screen:/login → svc-w:screen:/ayuda repo-w:src/menu.ts#L2",
    ]);
    const login = g.nodes.find((n) => n.id === "svc-w:screen:/login")!;
    expect(login.aliases).toEqual(["Login"]);
    expect(login.attributes.wrappedIn).toEqual([{ component: "repo-w:src/Shell.tsx#Shell", leaves: [{ to: "svc-w:screen:/ayuda", path: "/ayuda", type: "link", evidence: "repo-w:src/Shell.tsx#L4" }] }]);
    expect(g.nodes.find((n) => n.id === "svc-w:screen:/ayuda")!.attributes.fromWrappers).toEqual([{ component: "repo-w:src/Shell.tsx#Shell", type: "link", evidence: "repo-w:src/Shell.tsx#L4" }]);
  });
});
