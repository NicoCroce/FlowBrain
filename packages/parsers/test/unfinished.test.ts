import { describe, expect, it } from "vitest";
import { notImplemented } from "../src/unfinished.js";

const says = (path: string, text: string) => notImplemented(path, text, 1, text.split("\n").length);

describe("a method nobody wrote yet (dec. 422)", () => {
  it.each([
    ["a.ts", "async getPermissions({\n  requestContext: _,\n}: IGetPermissions): Promise<Permissions[]> {\n  // later\n  throw new AppError('Method not implemented.', 501, 'NOT_IMPLEMENTED');\n}", 5],
    ["a.ts", "list = (): never => {\n  throw new NotImplementedException();\n};", 2],
    ["a.js", "function list(req, res) {\n  res.status(501).json({ error: 'soon' });\n}", 2],
    ["a.js", "const list = (req, res) => res.sendStatus(501)", 1],
    ["a.py", "def list(self, user: User) -> list[Item]:\n    \"\"\"All of them.\"\"\"\n    raise NotImplementedError", 3],
    ["a.py", "def list(self, user: User):\n    raise NotImplementedError(\"soon\")", 2],
    ["a.php", "public function list(int $id): array\n{\n    throw new \\BadMethodCallException('Not implemented yet');\n}", 3],
    ["a.rb", "def list(id)\n  raise NotImplementedError, \"soon\"\nend", 2],
    ["a.go", "func (r *Repo) List(id string) ([]Item, error) {\n\treturn nil, status.Error(codes.Unimplemented, \"soon\")\n}", 2],
    ["a.go", "func (r *Repo) List() []Item {\n\tpanic(\"not implemented\")\n}", 2],
    ["A.cs", "public Task<Item> List(int id) => throw new NotImplementedException();", 1],
    ["A.java", "public List<Item> list(long id) throws IOException {\n  throw new UnsupportedOperationException(\"Not implemented yet\");\n}", 2],
    ["a.kt", "fun list(id: Long): List<Item> = TODO()", 1],
  ])("%s: %s", (path, text, line) => expect(says(path, text)).toBe(line));

  it.each([
    ["a.ts", "list(kind: string) {\n  if (kind === 'x') throw new Error('Not implemented');\n  return this.repo.list();\n}"],
    ["a.ts", "list(kind: string) {\n  if (kind === 'x') {\n    throw new Error('Not implemented');\n  }\n}"],
    ["a.ts", "list() {\n  this.log.warn('called');\n  throw new Error('Not implemented');\n}"],
    ["a.ts", "list() {\n  throw new Error('Forbidden');\n}"],
    ["a.ts", "list() {\n  // not implemented\n  throw new Error('Forbidden');\n}"],
    ["a.ts", "list() {\n  return this.features.filter((f) => f.implemented);\n}"],
    ["a.ts", "list() {\n  return 'orders not implemented: ' + this.count;\n}"],
    ["a.go", "func (r *Repo) List() []Item {\n\tr.count++\n\tpanic(\"not implemented\")\n}"],
    ["a.rb", "def list(id)\n  audit id\n  raise NotImplementedError\nend"],
    ["a.txt", "throw new Error('Not implemented')"],
  ])("something else is not: %s %s", (path, text) => expect(says(path, text)).toBeNull());
});
