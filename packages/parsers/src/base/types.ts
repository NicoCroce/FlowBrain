/**
 * Syntactic base (dec. 284): what a language's grammar says about a file, without model and without types. It is the
 * same in all projects: what a class, a method, a call, an import, an annotation or a literal is. Each language
 * produces it with its tree-sitter grammar (or, in TS/JS, with the TypeScript syntax tree) and two things come out of
 * here: the symbols and calls of the index (in languages without a typed parser) and the facts on which the project
 * profile rules (`profile.ts`) are applied, in all of them.
 */

export type BaseLanguage = "python" | "go" | "java" | "csharp" | "ruby" | "kotlin" | "typescript" | "php";

/**
 * An argument or a value as written. `text` always; the rest only if the syntax says so: `literal` (a text without
 * dynamic parts), `new` (the class of a `new X(...)`, `X(...)` in Python/Kotlin or `X.new` in Ruby), `name` (an
 * identifier or an `a.b.c` access), `key` (the name of a named argument, `prefix="/x"`, `path = "/x"`), `fields` (the
 * keys of a literal object or dictionary, with their values).
 */
export interface BaseValue {
  text: string;
  literal?: string;
  new?: string;
  name?: string;
  key?: string;
  fields?: Record<string, BaseValue>;
}

/**
 * A decorator, an annotation or an attribute, with its arguments. `name` is as written without `@`/`[]` (`app.get`,
 * `GetMapping`).
 */
export interface BaseAnnotation {
  name: string;
  line: number;
  args: BaseValue[];
}

export interface BaseParameter {
  name: string;
  /** The type as declared, if it is (`UserRepo`, `*Store`, `List<User>`). */
  type?: string;
}

export interface BaseField {
  name: string;
  /**
   * Declared type or, if there is none, the class it is created with (`self.repo = UserRepo()`, `@repo = Repo.new`).
   */
  type: string;
  line: number;
}

export interface BaseSymbol {
  /** `Class.method`, `function` or `Class` (in Go, the method of `func (s *Store) Get()` is `Store.Get`). */
  name: string;
  type: "class" | "interface" | "method" | "function";
  line: number;
  end: number;
  /** Owner class, in a method. */
  class?: string;
  /** Classes and interfaces it inherits from or implements, as written (short name). */
  bases?: string[];
  annotations: BaseAnnotation[];
  params?: BaseParameter[];
  /** In a class: its typed fields (declared, received in the constructor or assigned with `new`). */
  fields?: BaseField[];
  /** Go: the name of the receiver variable (`s` in `func (s *Store)`), which in the body is the instance. */
  receiver?: string;
}

export interface BaseCall {
  /** The symbol that contains it (`Class.method` or `function`); `null` at file level. */
  from: string | null;
  line: number;
  /** The receiver as written (`self.repo`, `this._x`, `s.db`, `UserRepo`, `@repo`); `null` in a bare call. */
  receiver: string | null;
  /** What is called (`save`, `get_user`, `Handle`). */
  name: string;
  args: BaseValue[];
  /** Only happens on the error path: an `except`/`catch`/`rescue` or, in Go, an `if err != nil { … }`. */
  onFailure?: true;
  /** The whole call as written, short (`self.repo.save(user)`). */
  text: string;
  /**
   * Last line of the call (with its arguments): a call whose line falls between `line` and `end` of another is inside
   * it (a route group).
   */
  end?: number;
  /**
   * Which name receives what is returned: the key of an object or dictionary (`repo: asClass(Repo)` → `repo`), a
   * variable (`router = APIRouter(...)` → `router`) or a field (`self.bus = Bus()` → `bus`). The profile's container
   * and prefix rules read it. ¶
   */
  assignedTo?: string;
}

export interface ImportBase {
  /** Module, package or namespace (`app.repo`, `github.com/x/store`, `com.x.repo.UserRepo`, `X.Y`, `./repo`). */
  module: string;
  /** Names it brings (`from m import a as b` → `{name: a, alias: b}`); empty if it brings the whole module. */
  names: Array<{ name: string; alias: string }>;
  /** The name the module gets in the file (`import x.y as z` → `z`; in Go, the last segment or the alias). */
  alias?: string;
  /** `from m import *`, `using X;`, `import x.y.*`: brings everything from the module. */
  all?: true;
  line: number;
}

/**
 * A local variable or a parameter whose type is known from what is written (`x = UserRepo()`, `var r = new Repo()`, `x
 * := NewStore()`).
 */
export interface LocalBase {
  from: string | null;
  name: string;
  type: string;
  line: number;
}

export interface FileBase {
  path: string;
  language: BaseLanguage;
  /** Package, namespace or module the file declares (`package com.x`, `namespace X.Y`, `package store`). */
  module?: string;
  imports: ImportBase[];
  symbols: BaseSymbol[];
  calls: BaseCall[];
  local: LocalBase[];
  /** Lines with syntax errors: the file was read halfway. */
  errors: number[];
}

export const emptyBase = (path: string, language: BaseLanguage): FileBase => ({ path, language, imports: [], symbols: [], calls: [], local: [], errors: [] });
