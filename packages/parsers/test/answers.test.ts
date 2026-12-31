import { describe, expect, it } from "vitest";
import { answersIn } from "../src/answers.js";

/** What a method does in the browser of whoever called: clearing a cookie or ending the session (dec. 419). */
const says = (path: string, text: string) => answersIn(path, text).map((a) => `${a.what === "clears_cookie" ? "cookie" : "session"}${a.name ? ` ${a.name}` : ""}`);

const YES: Record<string, Array<[string, string[]]>> = {
  "a.ts": [
    ["ctx.res.clearCookie('auth_token');", ["cookie auth_token"]],
    ["reply.clearCookie('sid', { path: '/' })", ["cookie sid"]],
    ["(await cookies()).delete('sid')", ["cookie sid"]],
    ["cookies().delete(\"sid\")", ["cookie sid"]],
    ["deleteCookie(c, 'sid')", ["cookie sid"]],
    ["res.cookie('sid', '', {\n  httpOnly: true,\n  maxAge: 0,\n})", ["cookie sid"]],
    ["res.cookie('sid', '', { expires: new Date(0) })", ["cookie sid"]],
    ["res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0')", ["cookie sid"]],
    ["req.session.destroy(() => res.end())", ["session"]],
    ["req.logout((e) => next(e))", ["session"]],
    ["req.session = null;", ["session"]],
  ],
  "a.py": [
    ["response.delete_cookie('sid')", ["cookie sid"]],
    ["response.set_cookie('sid', '', max_age=0)", ["cookie sid"]],
    ["    logout(request)", ["session"]],
    ["    logout_user()", ["session"]],
    ["request.session.flush()", ["session"]],
    ["session.pop('user', None)", ["session"]],
  ],
  "a.php": [
    ["<?php\nsetcookie('sid', '', time() - 3600);", ["cookie sid"]],
    ["<?php\nreturn response()->json([])->withoutCookie('sid');", ["cookie sid"]],
    ["<?php\nCookie::forget('sid');", ["cookie sid"]],
    ["<?php\nsession_destroy();", ["session"]],
    ["<?php\nAuth::guard('web')->logout();", ["session"]],
    ["<?php\n$request->session()->invalidate();", ["session"]],
  ],
  "a.rb": [["cookies.delete(:sid)", ["cookie sid"]], ["cookies.delete :sid", ["cookie sid"]], ["reset_session", ["session"]], ["sign_out current_user", ["session"]]],
  "a.go": [
    ["c.SetCookie(\"sid\", \"\", -1, \"/\", \"\", true, true)", ["cookie sid"]],
    ["http.SetCookie(w, &http.Cookie{Name: \"sid\", Value: \"\", MaxAge: -1})", ["cookie sid"]],
    ["session.Options.MaxAge = -1", ["cookie"]],
    ["c.ClearCookie(\"sid\")", ["cookie sid"]],
  ],
  "a.cs": [["Response.Cookies.Delete(\"sid\");", ["cookie sid"]], ["await HttpContext.SignOutAsync();", ["session"]], ["HttpContext.Session.Clear();", ["session"]]],
  "A.java": [["cookie.setMaxAge(0);", ["cookie"]], ["ResponseCookie.from(\"sid\", \"\").maxAge(0).build();", ["cookie"]], ["request.getSession().invalidate();", ["session"]], ["SecurityContextHolder.clearContext();", ["session"]]],
  "A.kt": [["cookie.setMaxAge(0)", ["cookie"]], ["call.sessions.clear<UserSession>()", ["session"]]],
};
// Setting a cookie, a database session and a cache are something else.
const NO: Record<string, string[]> = {
  "a.ts": ["res.cookie('sid', token, { maxAge: 1000 * 60 })", "res.cookie('sid', token)", "// res.clearCookie('sid')", "next(); // was res.clearCookie('sid')", "cache.delete('sid')", "const deleteCookie = (name) => {}", "deleteCookie('sid')", "client.set('session', '', { maxAge: 0 })"],
  "a.py": ["session.flush()", "db.session.clear()", "def logout(request):", "response.set_cookie('sid', token, max_age=3600)", "# logout_user()", "self.logout(user)"],
  "a.php": ["<?php\nsetcookie('sid', $token, time() + 3600);", "<?php\n$this->setcookie('sid', '');", "<?php\nAuth::login($user);"],
  "a.rb": ["cookies[:sid] = token", "# reset_session"],
  "a.go": ["c.SetCookie(\"sid\", token, 3600, \"/\", \"\", true, true)", "http.SetCookie(w, &http.Cookie{Name: \"sid\", Value: t, MaxAge: 3600})"],
  "a.cs": ["Response.Cookies.Append(\"sid\", token);", "_cache.Clear();"],
  "A.java": ["cookie.setMaxAge(3600);", "cache.invalidate(key);"],
  "a.sql": ["-- session.destroy("],
};

describe("where a method clears a cookie or ends the session", () => {
  for (const [path, cases] of Object.entries(YES)) it(`${path}: the usual ways`, () => { for (const [text, want] of cases) expect(says(path, text), text).toEqual(want); });
  for (const [path, cases] of Object.entries(NO)) it(`${path}: not what only looks like it`, () => { for (const text of cases) expect(says(path, text), text).toEqual([]); });
  it("says the line", () => expect(answersIn("a.ts", "\nfunction out(res) {\n  res.clearCookie('sid');\n}")).toEqual([{ line: 3, what: "clears_cookie", name: "sid" }]));
});
