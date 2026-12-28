/**
 * Guide for a model to write the tests that the FlowBrain specifications are missing. It is the text of the command
 * `/flowbrain-tests` (written by `flowbrain install`), what `flowbrain specs --guide-tests` prints and the guide the agent
 * follows when the viewer sends it a request. Unlike `/flowbrain-specs`, this one does write into the project's repos, but
 * only test files: the product code is not touched and each rule ends in one of four outcomes (a, b, c, d). It lives in
 * core because the viewer carries it in the downloadable `.md`.
 */
export const TESTS_GUIDE = `---
description: Resolves each FlowBrain rule: verifies it with a test, or reports why it can't
---

You are going to resolve FlowBrain rules that have no test today. Each rule lives in the page of its feature
(\`.flowbrain/<brain>/product/<feat>.md\`, under \`specs\`) with its plain-language text and the file that satisfies it.
This needs an agent with access to the repo (read the code and run the tests): a web chat won't do.

$ARGUMENTS

## Rules

- **Never modify the product code.** Not to fix it, not to "make it testable". You only create or extend
  test files in the project repos, with the tool and style each repo already uses.
- **Never leave a failing test in the repo.** A red test breaks continuous integration. If you wrote a failing test to show
  that the code does not satisfy the rule, that test goes inside the report (outcome c) and is deleted from the repo.
- **Do not open real environment files** (\`.env\` and the like) or use real external services: whatever is needed is
  mocked with what the repo's tests already use.
- **No commits or pushes.** The changes stay in each repo for the person to review.
- **One test per rule**, with a name that states the rule in the language of the repo's tests.
- **Say how to break each rule** (outcomes a and b): a test that passes proves nothing until it has been seen to fail. In
  \`breaks\`, give one to three small changes to the product code that make the rule false, and FlowBrain applies them **in a
  copy** and checks that the tests notice. You never apply them yourself. See «Breaking a rule».
- **Do not touch** \`texto\`, \`tipo\`, \`estado\` or \`manual\` of the rules.

## The four outcomes

Each rule ends in one, and only one, of these:

- **a. Verified with a new test**, written against the existing code, that passes.
- **b. It already had a test covering it.** Record that test; you write nothing.
- **c. The code does not satisfy the rule.** You don't touch the code or leave a failing test in the repo. Write a report with:
  what the rule says; what the code does today (\`file#Ln\`); what would have to change, in words; and the test that
  proves it, inside the report (not in the repo). Before giving c, rule out that the rule is badly written: if the code
  makes sense and the rule is the doubtful one, the report says so, because a person decides.
- **d. It cannot be tested without touching code.** The report says what the minimal adjustment would be (for example: export a
  function, inject a clock) and why it is needed.

## Breaking a rule

- \`file\`: \`repo:path\` of the product code (never a test). \`find\`: the exact text, copied from the file with its spaces, that
  appears **once** in it (add a line around it if it is repeated). \`replace\`: what goes in its place (empty: it is deleted).
  \`what\`: what stops being true, in one plain sentence, in the user's language.
- It has to break **this rule** and nothing else: remove the filter that separates one company from another, turn a comparison
  around, stop saving the field, skip the check. The code must still compile and run. A syntax error, an exception or
  deleting the whole function proves nothing: any test falls with that.
- Break it where the rule is really decided. If two places enforce it and one alone keeps it true, that change does not
  break it: choose one that does.
- If the rule says several things («only the owner **and** only while it is open»), give one for each.
- Do not choose the break to suit the test. If you see that the tests would not notice, that is what has to be known: write or
  strengthen a test until it does (outcome a), and give the break anyway.
- **A test that replaces with a mock the piece that decides the rule does not verify it.** Test that piece.

## Steps

1. **What is missing.** If the request includes rules, those are the ones. Otherwise: \`flowbrain specs --untested --brain <brain>\` lists the
   features with untested rules, and \`flowbrain specs <feat> --untested --brain <brain>\` each rule with its
   file. \`negocio\` (business) rules first. \`flowbrain brains\` gives the folder of each repo.

2. **How the repo tests.** Before writing, look at how that repo does it: the \`package.json\` (\`vitest\`, \`jest\`), the
   \`composer.json\` or \`phpunit.xml\` (PHPUnit), the \`pyproject.toml\` (pytest), and two or three existing tests near the
   file that satisfies the rule. Copy their style: where the files go, how they are named, what is mocked and with what. If the
   repo has the tool but no tests, follow the tool's convention (\`*.test.tsx\` next to the file).

3. **One rule at a time.** First look for an existing test that covers it (b). If there is none, read the file that satisfies it (with
   \`flowbrain flow\` or \`flowbrain screen\` if you need the flow) and write the test against the code as it is.
   Run only that test file with \`flowbrain test <repo-x:path>\` (several files, separated by spaces): it uses the repo's
   runner, from the right package of a monorepo and with the Node the project asks for, and shows each failure. Use it alone in
   its line, without \`cd\`, pipes or variables before it. If a test only fails because of the environment, do not add
   workarounds to the test: say it.
   - It passes: outcome a.
   - It fails because of how the test is written: fix the test.
   - It fails because the code does not do what the rule says: outcome c. Keep the test for the report and delete it from the repo.
   - There is no way to test it without changing the code: outcome d.

   Write test files with your editing tools, not with a script: a command that was not allowed leaves the file as it was.
   Check that \`flowbrain test\` names the test you just wrote. FlowBrain looks for each test you cite in its file, and one
   that is not there does not count.

4. **Answer.** Finish with a \`flowbrain-results\` block with one entry per rule, with \`brain\`,
   \`feature\` (the local id, \`feat-…\`) and \`rule\` exactly as they appear in the request:

   \`\`\`flowbrain-results
   [
     { "brain": "web", "feature": "feat-payments", "rule": "rejects-expired-card", "result": "a",
       "tests": ["repo-shop:src/payments/validate-card.test.ts::rejects an expired card"],
       "breaks": [{ "file": "repo-shop:src/payments/validate-card.ts", "find": "card.expires < today",
                    "replace": "false", "what": "An expired card is accepted" }] },
     { "brain": "web", "feature": "feat-payments", "rule": "retries-charge", "result": "b",
       "tests": ["repo-shop:src/payments/charge.test.ts::retries up to three times"],
       "breaks": [{ "file": "repo-shop:src/payments/charge.ts", "find": "attempt < retries",
                    "replace": "attempt < retries - 1", "what": "It stops one attempt earlier" }] },
     { "brain": "web", "feature": "feat-payments", "rule": "maximum-discount", "result": "c",
       "today": "src/payments/discount.ts#L40: accepts up to 100% discount",
       "change": "Cap the discount at the 50% the rule states.",
       "test": "it('rejects more than 50%', () => { expect(() => discount(100, 60)).toThrow() })" },
     { "brain": "web", "feature": "feat-payments", "rule": "charges-in-local-time", "result": "d",
       "adjustment": "Take the time as a parameter in charge(): today it uses new Date() inside." }
   ]
   \`\`\`

   The tests of a and b go as \`repo:path::test case name\`, with the name verbatim.

5. **Record.** If the rules were requested from the viewer, the server records what you answered: don't edit the pages or
   compile. If you work on your own (for example, from a \`.md\` you were given), record it yourself:
   - a and b: add each test to the rule's \`tests\`, and its \`breaks\`. Never delete one that was there.
   - c and d: add \`finding\` to the rule, with \`result: code_does_not_comply\` or \`not_testable\`, \`today\` (c only), \`change\`
     (what to change; in d, the minimal adjustment) and \`test\` (c only, as a \`|\` block scalar).

   Then \`flowbrain compile\` inside \`.flowbrain/<brain>/\` and \`flowbrain specs <feat> --brain <brain>\`: the
   rules with a or b no longer have \`noTest\` and their tests don't appear in \`broken\` (if they do, the name or the path don't
   match). Findings are shown with \`flowbrain specs --findings\`.

6. **Report**, briefly: how many rules ended in each outcome, the test files you wrote, and that the
   changes in the repos were left uncommitted for review.
`;
