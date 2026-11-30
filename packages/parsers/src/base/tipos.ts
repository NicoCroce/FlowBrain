/**
 * Base sintáctica (dec. 284): lo que la gramática de un lenguaje dice de un archivo, sin modelo y sin tipos. Es igual
 * en todos los proyectos: qué es una clase, un método, una llamada, un import, una anotación o un literal. Cada
 * lenguaje la produce con su gramática de tree-sitter (o, en TS/JS, con el árbol sintáctico de TypeScript) y de acá
 * salen dos cosas: los símbolos y llamadas del índice (en los lenguajes sin parser con tipos) y los hechos sobre los
 * que se aplican las reglas del perfil del proyecto (`perfil.ts`), en todos.
 */

export type LenguajeBase = "python" | "go" | "java" | "csharp" | "ruby" | "kotlin" | "typescript" | "php";

/**
 * Un argumento o un valor tal como está escrito. `texto` siempre; lo demás solo si la sintaxis lo dice:
 * `literal` (un texto sin partes dinámicas), `nuevo` (la clase de un `new X(...)`, `X(...)` en Python/Kotlin o
 * `X.new` en Ruby), `nombre` (un identificador o un acceso `a.b.c`), `clave` (el nombre de un argumento con nombre,
 * `prefix="/x"`, `path = "/x"`), `campos` (las claves de un objeto o diccionario literal, con sus valores).
 */
export interface ValorBase {
  texto: string;
  literal?: string;
  nuevo?: string;
  nombre?: string;
  clave?: string;
  campos?: Record<string, ValorBase>;
}

/** Un decorador, una anotación o un atributo, con sus argumentos. `nombre` es como está escrito sin `@`/`[]` (`app.get`, `GetMapping`). */
export interface AnotacionBase {
  nombre: string;
  linea: number;
  args: ValorBase[];
}

export interface ParametroBase {
  nombre: string;
  /** El tipo como está declarado, si lo está (`UserRepo`, `*Store`, `List<User>`). */
  tipo?: string;
}

export interface CampoBase {
  nombre: string;
  /** Tipo declarado o, si no lo hay, la clase con la que se crea (`self.repo = UserRepo()`, `@repo = Repo.new`). */
  tipo: string;
  linea: number;
}

export interface SimboloBase {
  /** `Clase.metodo`, `funcion` o `Clase` (en Go, el método de `func (s *Store) Get()` es `Store.Get`). */
  nombre: string;
  tipo: "clase" | "interfaz" | "metodo" | "funcion";
  linea: number;
  fin: number;
  /** Clase dueña, en un método. */
  clase?: string;
  /** Clases e interfaces de las que hereda o que implementa, como están escritas (nombre corto). */
  bases?: string[];
  anotaciones: AnotacionBase[];
  params?: ParametroBase[];
  /** En una clase: sus campos con tipo (declarados, recibidos en el constructor o asignados con `new`). */
  campos?: CampoBase[];
  /** Go: el nombre de la variable receptora (`s` en `func (s *Store)`), que en el cuerpo es la instancia. */
  receptor?: string;
}

export interface LlamadaBase {
  /** El símbolo que la contiene (`Clase.metodo` o `funcion`); `null` en el nivel del archivo. */
  desde: string | null;
  linea: number;
  /** El receptor como está escrito (`self.repo`, `this._x`, `s.db`, `UserRepo`, `@repo`); `null` en una llamada suelta. */
  receptor: string | null;
  /** Lo que se llama (`save`, `get_user`, `Handle`). */
  nombre: string;
  args: ValorBase[];
  /** Solo ocurre en el camino de error: un `except`/`catch`/`rescue` o, en Go, un `if err != nil { … }`. */
  siFalla?: true;
  /** La llamada entera como está escrita, corta (`self.repo.save(user)`). */
  texto: string;
  /** Última línea de la llamada (con sus argumentos): una llamada cuya línea cae entre `linea` y `fin` de otra está adentro de ella (un grupo de rutas). */
  fin?: number;
  /**
   * A qué nombre se asigna lo que devuelve: la clave de un objeto o diccionario (`repo: asClass(Repo)` → `repo`), una
   * variable (`router = APIRouter(...)` → `router`) o un campo (`self.bus = Bus()` → `bus`). Lo leen las reglas de
   * contenedor y de prefijo del perfil.
   */
  asignadoA?: string;
}

export interface ImportBase {
  /** Módulo, paquete o namespace (`app.repo`, `github.com/x/store`, `com.x.repo.UserRepo`, `X.Y`, `./repo`). */
  modulo: string;
  /** Nombres que trae (`from m import a as b` → `{nombre: a, alias: b}`); vacío si trae el módulo entero. */
  nombres: Array<{ nombre: string; alias: string }>;
  /** Con qué nombre queda el módulo en el archivo (`import x.y as z` → `z`; en Go, el último segmento o el alias). */
  alias?: string;
  /** `from m import *`, `using X;`, `import x.y.*`: trae todo lo del módulo. */
  todo?: true;
  linea: number;
}

/** Una variable local o un parámetro cuyo tipo se sabe por lo que está escrito (`x = UserRepo()`, `var r = new Repo()`, `x := NewStore()`). */
export interface LocalBase {
  desde: string | null;
  nombre: string;
  tipo: string;
  linea: number;
}

export interface BaseArchivo {
  ruta: string;
  lenguaje: LenguajeBase;
  /** Paquete, namespace o módulo que el archivo declara (`package com.x`, `namespace X.Y`, `package store`). */
  modulo?: string;
  imports: ImportBase[];
  simbolos: SimboloBase[];
  llamadas: LlamadaBase[];
  locales: LocalBase[];
  /** Líneas con errores de sintaxis: el archivo se leyó a medias. */
  errores: number[];
}

export const baseVacia = (ruta: string, lenguaje: LenguajeBase): BaseArchivo => ({ ruta, lenguaje, imports: [], simbolos: [], llamadas: [], locales: [], errores: [] });
