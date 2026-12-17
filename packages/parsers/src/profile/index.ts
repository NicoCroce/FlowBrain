import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readBasePhp } from "../base/php.js";
import type { FileBase } from "../base/types.js";
import { readBaseTypescript } from "../base/typescript.js";
import type { Extraction, SourceRepo } from "../types.js";
import { applyProfiles, type ProfileLayers, type ProfileSource, type RuleReport } from "./apply.js";
import { readProfile, PROFILE_REPORT_PATH } from "./format.js";
import { repoFrameworks, pythonMounts, djangoRoutes, railsRoutes } from "./included.js";
import { testsReport, type TestsReport } from "./tests.js";
import { repoCoverage, repoDependencies, profileValidity, type ProfileCoverage, type Validity } from "./validity.js";

export * from "./format.js";
export * from "./tests.js";
export { applyProfiles, satisfies, type RuleReport, type ProfileSource, type ProfileLayers } from "./apply.js";
export { FRAMEWORKS, repoFrameworks, pythonMounts, djangoRoutes, railsRoutes } from "./included.js";
export { matches, evaluate } from "./template.js";
export { repoCoverage, profileValidity, IS_CODE, type Validity, type ProfileCoverage } from "./validity.js";

/**
 * What a repo's profile leaves on each run (`_build/profile/<repo>.json`): read by `status`, `coverage`, the fidelity
 * and the MCP.
 */
export interface ProfileReport {
  repo: string;
  /** The project profile (`profiles/<repo>.yaml`), or `null` if the repo has none. */
  file: string | null;
  /** Format errors: with errors, the profile is not applied. */
  errors: string[];
  /** Frameworks FlowBrain recognized on its own (their rules come out with origin `parser`). */
  frameworks: string[];
  rules: RuleReport[];
  coverage: ProfileCoverage;
  /** How its tests run, as the profile says. */
  tests: TestsReport;
  /** `null` without a project profile. */
  validity: Validity | null;
}

export interface InProgressProfile {
  layers: ProfileLayers;
  /** Applies the wrapper rules (after the index reads the one from the text). */
  wrappers(): void;
  /** Closes the report with the final extraction (coverage and validity). */
  report(x: Extraction, isTest: (r: string) => boolean): Promise<ProfileReport>;
}

/**
 * Applies the recognized frameworks and the project profile over the extraction (dec. 285-287). It goes after the
 * parsers and before the extractors (which may correct what the profile says).
 */
export async function applyRepoProfile(brainRoot: string, repoId: string, repo: SourceRepo, x: Extraction): Promise<InProgressProfile> {
  const read = await readProfile(brainRoot, repoId);
  const frameworks = repoFrameworks(repo);
  const sources: ProfileSource[] = frameworks.map((f) => ({ source: f.name, origin: "parser" as const, profile: f.profile }));
  if (read?.profile) sources.push({ source: read.path, origin: "profile", profile: read.profile });
  // The TS/JS and PHP base is only needed if there is a project profile (the included frameworks are of other
  // languages).
  const bases: FileBase[] = [...(x.base ?? [])];
  if (read?.profile) {
    bases.push(...readBaseTypescript(repo));
    if (repo.files.some((a) => a.endsWith(".php"))) bases.push(...(await readBasePhp(repo)));
  }
  const r = applyProfiles(repo, x, bases, sources);
  const rails = frameworks.some((f) => f.name === "rails-jobs") ? railsRoutes(repo, x, bases) : null;
  if (rails) r.rules.unshift(rails);
  const mounts = frameworks.some((f) => f.name === "fastapi" || f.name === "flask") ? pythonMounts(repo, x, bases) : null;
  if (mounts) r.rules.unshift(mounts);
  const django = frameworks.some((f) => f.name === "django") ? djangoRoutes(repo, x, bases) : null;
  if (django) r.rules.unshift(django);
  return {
    layers: r.layers,
    wrappers: r.wrappers,
    report: async (xf, isTest) => {
      const coverage = repoCoverage(repo, xf, r.rules, r.layers, isTest);
      let previous: ProfileReport | null = null;
      try {
        previous = JSON.parse(await readFile(join(brainRoot, PROFILE_REPORT_PATH(repoId)), "utf8")) as ProfileReport;
      } catch {
        previous = null;
      }
      const testFiles = xf.files.filter((a) => a.cases?.length).map((a) => a.path);
      const tests = await testsReport(read?.profile?.tests, testFiles, (p) => readFile(join(repo.root, p), "utf8").catch(() => null));
      return {
        repo: repoId,
        file: read?.path ?? null,
        errors: read?.errors ?? [],
        frameworks: frameworks.map((f) => f.name),
        rules: r.rules,
        coverage,
        tests,
        validity: read?.profile ? profileValidity(read.profile, r.rules, coverage, repoDependencies(repo), previous?.rules ?? null, tests) : null,
      };
    },
  };
}
