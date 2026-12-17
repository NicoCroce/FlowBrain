/**
 * How to find out and write down with what a repo runs its tests (dec. 343): a step of the study guide, and the whole task of
 * an `engine` request from the viewer.
 */
export const ENGINES_HOW = `- **Find out, do not assume.** Read the manifests and their scripts (\`package.json\`, \`pom.xml\`, \`build.gradle\`,
  \`*.csproj\`, \`Gemfile\`, \`Cargo.toml\`, \`go.mod\`, \`pyproject.toml\`, \`Makefile\`), the runner's configuration, the CI
  (\`.github/workflows\`, \`bitbucket-pipelines.yml\`, \`.gitlab-ci.yml\`) and the README. Then open two or three test files: the
  imports and the annotations say which engine really runs them. The CI is the best source: that command works.
- **One entry per engine** (unit and end to end, the app and the server, are different ones), in \`tests\` of the profile:

  \`\`\`yaml
  tests:
    - id: unit
      engine: JUnit 5 with Maven          # name and version, for people
      folder: api                         # where it runs, from the repo; without it, the repo
      files: "src/test/java/**/*Test.java"   # which files it runs, from its folder (a glob or a list)
      all: "./mvnw -B test"
      some: "./mvnw -B test -Dtest={targets}"   # only these tests: {targets} is replaced
      target: "{name}"                    # what each file puts in {targets}
      join: ","                           # joined in one argument; without it, one argument each
      results: { format: junit, path: "target/surefire-reports/TEST-*.xml" }
      coverage: "target/site/jacoco/jacoco.xml"   # only if this same command leaves it
      needs: ["Java 21", "Docker, for the database"]
      evidence:                           # text of the repo that says so: when it is gone, this is out of date
        - { file: api/pom.xml, contains: "junit-jupiter" }
  \`\`\`

- **\`target\`** takes \`{file}\` (the path from the folder; the default), \`{name}\` (without its extension), \`{class}\` (with its
  package or namespace) and \`{dir}\` (\`./folder\`). Gradle: \`some: "./gradlew test {targets}"\`, \`target: "--tests {class}"\`.
  Leave \`some\` out only if the engine cannot choose: then it always runs them all.
- **\`results\`** is what makes each test visible. Formats FlowBrain reads: \`junit\` (Maven, Gradle, pytest, PHPUnit and most
  others), \`jest\` (also Vitest's json), \`go\` (\`go test -json\`), \`trx\` (\`dotnet test --logger trx\`) and \`rspec\`
  (\`--format json\`). Without \`path\` they are read from the standard output. Write \`{out}\` in the command and in \`path\` for a
  folder of FlowBrain's outside the repo (\`--logger "trx;LogFileName={out}/r.trx"\`). Ask for a format the engine already has:
  never add a dependency. If it has none, \`format: none\`: it only says whether the run passed.
- **The command is one program with its arguments.** There is no shell: no \`&&\`, pipes, redirections or variables. Prefer the
  project's own wrapper (\`./mvnw\`, \`./gradlew\`, \`vendor/bin/…\`) to a global tool. Nothing that installs, deploys, watches or
  writes outside its build folder. What has to be there before goes in \`needs\`.
- **\`evidence\`** names short, stable text (a dependency, a configuration key), not a version that changes every week, and
  never a test file: one that is renamed would leave the engine out of date. The path goes from the repo, not from \`folder\`.
- **Files that are not obvious** (\`PayTest.java\` outside \`src/test\`, \`checks/*.rb\`) are known as tests only through \`files\`.
- **No tests in the repo:** \`tests: []\`. It says you looked.
- **Never approve it yourself.** The command runs on a person's machine: FlowBrain runs it only after a person approves it there.
  Do not run \`flowbrain profile tests approve\` nor use \`--approve\` without their explicit yes.
- Validate with \`flowbrain profile check <file>\`.`;

/** Guide of an `engine` request (Tests of a change): only the `tests` section of one or more profiles. */
export const ENGINE_GUIDE = `You are going to find out how some repos of this project run their tests and write it in their FlowBrain project
profile, so a person can run them from the viewer.

$ARGUMENTS

## Limits

- **Do not modify the project's repositories.** You only write the \`tests\` section of \`.flowbrain/<brain>/profiles/<repo-id>.yaml\`.
  If the file exists, keep everything else as it is; if it does not, create it with \`version: 1\` and \`tests\`.
- **Do not run the tests.** The person approves the command and runs it from the viewer.
- **Do not open real environment files** (\`.env\` and similar). No network.

## How

${ENGINES_HOW}

Answer in the user's language, in a few lines: which engine each repo uses, where you read it, and what it needs to run.
If you could not find it out, say what is missing.
`;
