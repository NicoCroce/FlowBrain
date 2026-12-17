import { describe, expect, it } from "vitest";
import { engineHash, engineOutdated, engineRuns, engineWords, targetOf, testsReport, TestEngineSchema, validateProfileText, type TestEngine } from "../src/index.js";

const engine = (o: object = {}): TestEngine => TestEngineSchema.parse({
  id: "unit", engine: "JUnit 5 with Maven", folder: "api", files: "src/test/java/**/*Test.java", all: "./mvnw -B test", some: "./mvnw -B test -Dtest={targets}", target: "{name}", join: ",",
  results: { format: "junit", path: "target/surefire-reports/TEST-*.xml" }, evidence: [{ file: "api/pom.xml", contains: "junit-jupiter" }], ...o,
});
const errors = (o: object) => validateProfileText(JSON.stringify({ version: 1, tests: [{ ...engine(), ...o }] })).errors.join("\n");

describe("how the tests run, in the project profile", () => {
  it("accepts an engine of any language, and a repo with no tests", () => {
    expect(errors({})).toBe("");
    expect(validateProfileText("version: 1\ntests: []").errors).toEqual([]);
    expect(validateProfileText(JSON.stringify({ version: 1, tests: [engine(), engine()] })).errors.join()).toContain("tests.unit: duplicated id");
  });

  it("the command is one program, with no shell, and nothing leaves the repo", () => {
    for (const all of ["npm i && npm test", "npm test; rm x", "npm test | tee x", "npm test > out.txt", "echo $(id)", "echo `id`", "A=1 npm test"]) expect(errors({ all }), all).not.toBe("");
    for (const o of [{ folder: "../other" }, { folder: "/etc" }, { coverage: "../../x.xml" }, { results: { format: "junit", path: "/tmp/r.xml" } }, { results: { format: "junit", path: "{out}/../x" } }, { evidence: [{ file: "../x", contains: "yy" }] }, { evidence: [] }, { some: "./mvnw test" }, { target: "{nope}" }, { results: { format: "tap" } }]) expect(errors(o), JSON.stringify(o)).not.toBe("");
    expect(errors({ results: { format: "trx", path: "{out}/r.trx" } })).toBe("");
  });

  it("knows which files it runs, from its folder", () => {
    const e = engine();
    expect(engineRuns(e, "api/src/test/java/shop/PayTest.java")).toBe(true);
    for (const f of ["src/test/java/shop/PayTest.java", "api/src/main/java/shop/WellnessTest.java", "api/src/test/java/shop/Helper.java"]) expect(engineRuns(e, f), f).toBe(false);
  });

  it("names each test the way its engine asks for it", () => {
    const java = "package shop.pay;\nclass PayTest {}", f = "src/test/java/shop/pay/PayTest.java", words = (o: object, ts: string[]) => engineWords(engine(o), ts, "/out");
    expect([undefined, "{name}", "{class}", "{dir}"].map((target) => targetOf(engine({ target }), f, java))).toEqual([f, "PayTest", "shop.pay.PayTest", "./src/test/java/shop/pay"]);
    expect(targetOf(engine({ target: "{class}" }), "PayTests.cs", "namespace Shop.Tests;\n")).toBe("Shop.Tests.PayTests");
    expect(words({}, ["A", "B", "A"])).toEqual(["./mvnw", "-B", "test", "-Dtest=A,B"]);
    expect(words({ some: "./gradlew test {targets}", target: "--tests {class}", join: undefined }, ["--tests a.A", "--tests a.B"])).toEqual(["./gradlew", "test", "--tests", "a.A", "--tests", "a.B"]);
    // A path with a space is still one argument.
    expect(words({ some: "rspec --out {out}/r.json {targets}", target: undefined, join: undefined }, ["spec/a b.rb", "spec/c.rb"])).toEqual(["rspec", "--out", "/out/r.json", "spec/a b.rb", "spec/c.rb"]);
    expect(words({ some: undefined }, ["A"])).toEqual(["./mvnw", "-B", "test"]);
  });

  it("what is approved is what runs and what is read: its name and its notes are not part of it", () => {
    const h = engineHash(engine());
    expect(engineHash(engine({ engine: "Other", note: "x", needs: ["Java"] }))).toBe(h);
    for (const o of [{ all: "./mvnw verify" }, { some: "./mvnw test -Dx={targets}" }, { folder: "." }, { results: { format: "junit", path: "x/*.xml" } }, { coverage: "c.xml" }]) expect(engineHash(engine(o))).not.toBe(h);
  });

  it("is out of date when the repo no longer says so", async () => {
    const at = (text: string | null) => engineOutdated(engine(), () => text);
    expect(await at("<artifactId>junit-jupiter</artifactId>")).toBeNull();
    expect(await at("testng")).toBe('api/pom.xml no longer says "junit-jupiter"');
    expect(await at(null)).toBe("api/pom.xml is not there");
    const r = await testsReport([engine()], ["api/src/test/java/PayTest.java", "web/a.test.ts"], async () => "testng");
    expect(r).toMatchObject({ files: 2, engines: [{ id: "unit", files: 1, outdated: expect.stringContaining("no longer says") }], unassigned: ["web/a.test.ts"] });
  });
});
