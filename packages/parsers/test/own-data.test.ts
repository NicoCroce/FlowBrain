import { describe, expect, it } from "vitest";
import { bare, ownData } from "../src/own-data.js";

/** An endpoint that answers with what the back end already has (dec. 421). The code is the whole file; the method, `out`. */
const says = (path: string, text: string, calls: Array<{ line: number; name: string }> = [], constant?: (n: string, p: string | null) => string | null) => {
  const r = ownData(path, text, { name: "out", line: 1, end: text.split("\n").length }, calls, constant);
  return r && [r.what, ...r.names].join(" ");
};
const YES: Array<[string, string, string]> = [
  ["a.ts", "export function out(_req: Request, res: Response) {\n  res.json({ version: process.env.APP_VERSION });\n}", "reads_env APP_VERSION"],
  ["a.ts", "out = () =>\n  publicProcedure\n    .input(z.object({ a: z.string() }))\n    .query(async () => {\n      return { max: 25, kinds: ['a', 'b'] };\n    });", "fixed"],
  ["a.ts", "export const out = (_req, res) => res.sendStatus(200);", "fixed"],
  ["a.ts", "export async function out(req, res) {\n  // it used to call db.find()\n  return res.status(200).json({ user: req.user });\n}", "held"],
  ["a.ts", "@Get('version')\nout(): string {\n  return this.configService.get<string>('APP_VERSION');\n}", "reads_env APP_VERSION"],
  ["a.py", "@app.get('/version')\ndef out():\n    return {'version': os.environ.get('APP_VERSION')}", "reads_env APP_VERSION"],
  ["a.py", "@app.get('/health')\nasync def out():\n    return {'status': 'ok'}", "fixed"],
  ["a.php", "public function out()\n{\n    return response()->json(['version' => env('APP_VERSION')]);\n}", "reads_env APP_VERSION"],
  ["a.php", "public function out()\n{\n    return response()->json(['name' => config('app.name')]);\n}", "reads_env app.name"],
  ["a.php", "public function out()\n{\n    return ['max' => 25];\n}", "fixed"],
  ["a.rb", "def out\n  render json: { version: ENV['APP_VERSION'] }\nend", "reads_env APP_VERSION"],
  ["a.rb", "def out\n  render json: { max: 25 }, status: :ok\nend", "fixed"],
  ["a.go", "func out(c *gin.Context) {\n\tc.JSON(200, gin.H{\"version\": os.Getenv(\"APP_VERSION\")})\n}", "reads_env APP_VERSION"],
  ["A.java", "@GetMapping(\"/version\")\npublic String out() {\n    return System.getenv(\"APP_VERSION\");\n}", "reads_env APP_VERSION"],
  ["A.java", "@GetMapping(\"/health\")\npublic ResponseEntity<String> out() {\n    return ResponseEntity.ok(\"up\");\n}", "fixed"],
  ["A.kt", "@GetMapping(\"/version\")\nfun out(): String = System.getenv(\"APP_VERSION\")", "reads_env APP_VERSION"],
  ["A.cs", "[HttpGet(\"version\")]\npublic IActionResult out()\n{\n    return Ok(Environment.GetEnvironmentVariable(\"APP_VERSION\"));\n}", "reads_env APP_VERSION"],
  ["A.cs", "[HttpGet(\"max\")]\npublic IActionResult out() => Ok(25);", "fixed"],
];
// Something in it is not explained: nothing is said, and the gap stays.
const NO: Array<[string, string]> = [
  ["a.ts", "export async function out(req, res) {\n  res.json(await store.find(req.params.id));\n}"],
  ["a.ts", "export async function out(req, res) {\n  res.json({ v: process.env.V, n: count() });\n}"],
  ["a.ts", "export async function out(req, res) {\n  const rows = await sql`select 1`;\n  res.json(rows);\n}"],
  ["a.ts", "export async function out(req, res) {\n  res.json(await pending);\n}"],
  ["a.ts", "export async function out(req, res) {\n  res.send(`n: ${count()}`);\n}"],
  ["a.ts", "out = () => procedure.query(() => {\n  throw new TRPCError({ code: 'NOT_IMPLEMENTED' });\n});"],
  ["a.ts", "out(req, res) {\n}"],
  ["a.py", "@app.get('/x')\ndef out(db = Depends(get_db)):\n    return {'a': 1}"],
  ["a.py", "def out(request):\n    return JsonResponse({'n': User.objects.count()})"],
  ["a.py", "def out():\n    return f\"{count()}\""],
  ["a.php", "public function out(User $user)\n{\n    return ['orders' => $user->orders];\n}"],
  ["a.php", "public function out()\n{\n    return User::all();\n}"],
  ["a.rb", "def out\n  render json: User.all\nend"],
  ["a.rb", "def out\n  render json: { total: total }\nend"],
  ["a.go", "func out(c *gin.Context) {\n\tc.JSON(200, store.All())\n}"],
  ["A.java", "public List<User> out() {\n    return repo.findAll();\n}"],
  ["A.kt", "fun out(): Int {\n    return db.query { 1 }\n}"],
  ["A.cs", "public async Task<IActionResult> out()\n{\n    return Ok(await _db.Users.ToListAsync());\n}"],
];

describe("an endpoint that answers with what the back end already has", () => {
  for (const [path, text, want] of YES) it(`${path}: ${want} · ${text.split("\n").slice(-2)[0]!.trim()}`, () => expect(says(path, text)).toBe(want));
  for (const [path, text] of NO) it(`${path}: something is not explained · ${text.replace(/\s+/g, " ").slice(0, 90)}`, () => expect(says(path, text)).toBeNull());
  it("a constant or a configuration object is read where it is written", () => {
    const text = "export function out(_req, res) {\n  res.json({ v: config.version, max: LIMIT });\n}";
    expect(says("a.ts", text)).toBe("held");
    expect(says("a.ts", text, [], (n) => (n === "config" ? "process.env.APP_VERSION" : "25"))).toBe("reads_env APP_VERSION");
    expect(says("a.ts", text, [], () => "'1.2'")).toBe("fixed");
  });
  it("a call to a method of the project is explained by that method", () => {
    const text = "export function out(_req, res) {\n  res.json(service.version());\n}";
    expect(says("a.ts", text)).toBeNull();
    expect(says("a.ts", text, [{ line: 2, name: "version" }])).toBe("passes");
    // A procedure whose function is made by an executor.
    const made = "out = () =>\n  protectedProcedure.query(\n    executeService(\n      this.service.version.bind(this.service),\n    ),\n  );";
    expect(says("a.ts", made, [{ line: 3, name: "executeService" }, { line: 4, name: "version" }])).toBe("passes");
    expect(says("a.ts", made, [{ line: 3, name: "executeService" }])).toBeNull();
  });
  it("comments and strings are not code, except what a string interpolates", () => {
    expect(bare("a('b(c)') // d()\n", "js")).toBe("a('    ')       \n");
    expect(bare("a(`${b()}`)", "js")).toBe("a(`${b()}`)");
  });
});
