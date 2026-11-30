import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { ALCANCES_ENVOLTURA, cmp, escribirAtomico, normalizarRuta, ROLES_ENVOLTURA } from "@flowbrain/core";
import { CATEGORIAS_EFECTO, paqueteDe, type AlcanceEnvoltura, type CategoriaEfecto, type CamposLlamada, type Despacho, type Extraccion, type Forma, type Liga, type RepoFuente, type RolEnvoltura } from "./tipos.js";

/**
 * Extractores del proyecto: programas chicos, escritos para un repo en particular (por una persona o por un modelo que
 * estudió cómo está hecho), que completan lo que los parsers de FlowBrain no entienden. Viven en
 * `<brain>/extractors/<repo-id>/` y corren en cada indexación, después de los parsers.
 *
 * Contrato: el programa recibe la ruta del repo como primer argumento (y en `FLOWBRAIN_REPO`), corre parado en ella e
 * imprime un JSON por la salida estándar. Cómo lo arma es asunto suyo: el lenguaje del repo no importa. FlowBrain no le
 * cree: cada dato tiene que citar un archivo del repo y una línea que exista y que diga lo que el dato afirma (el nombre
 * del símbolo, de lo que se llama, un segmento de la ruta o el método, la tabla o su modelo, la envoltura; la ruta de la
 * pantalla o su componente; la ruta de la navegación, o el método que navega si la ruta se arma; el nombre del evento o
 * la constante que lo nombra; lo que llama un efecto o su dependencia), en ella o en las dos siguientes sin salirse del
 * símbolo que la contiene; una línea en blanco nunca vale. Lo que no se comprueba se descarta y queda en el informe. Lo que entra sale con `origen: extractor`
 * (confianza menor que la de un parser): lo escribió un programa del proyecto, no lo leyó FlowBrain.
 *
 * Seguridad: un extractor es código del repo que se ejecuta. Solo corre si su contenido está aprobado en esta máquina
 * (sha256 en `_build/extractores-aprobados.json`, que no se versiona; `flowbrain extractors approve`, o
 * `--approve-extractors` al indexar a mano). Uno nuevo o cambiado (un `git pull`) no corre hasta que alguien lo apruebe,
 * y desde un indexado automático (`sync`, `serve --sync`) nunca se aprueba. Fuera de macOS no hay sandbox: además hace
 * falta aceptarlo (`FLOWBRAIN_EXTRACTORES_SIN_SANDBOX=1` o `flowbrain extractors approve --without-sandbox`). Lo que no
 * corre deja un aviso y, si una versión aprobada ya había corrido, se usa su última salida (validada contra el código de hoy).
 *
 * ```json
 * {
 *   "simbolos":     [{ "archivo": "src/Pedidos.go", "nombre": "PedidosHandler.Crear", "tipo": "metodo", "linea": 20, "fin": 41 }],
 *   "invocaciones": [{ "desde": { "archivo": "…", "simbolo": "…" }, "hacia": { "archivo": "…", "simbolo": "…" }, "linea": 27 },
 *                    { "desde": { "archivo": "src/bus.go", "simbolo": "Ejecutar" }, "hacia": { "archivo": "src/crear.go", "simbolo": "Crear.Handle" }, "linea": 9, "despacho": { "por": "0" } },
 *                    { "desde": { "archivo": "src/svc.go", "simbolo": "Svc.Crear" }, "hacia": { "archivo": "src/bus.go", "simbolo": "Ejecutar" }, "linea": 14, "liga": [{ "por": "0", "a": ["src/crear.go#Crear"] }] },
 *                    { "desde": { "archivo": "src/api.cs", "simbolo": "Api.Crear" }, "hacia": { "archivo": "src/crear.cs", "simbolo": "CrearHandler.Handle" }, "linea": 30, "llamada": "CrearCommand" }],
 *   "referencias":  [{ "desde": { "archivo": "src/Pedidos.go", "simbolo": "PedidosHandler.Crear" }, "hacia": { "archivo": "src/tipos.go", "simbolo": "EstadoPedido" }, "linea": 30 }],
 *   "endpoints":    [{ "metodo": "POST", "ruta": "/pedidos", "archivo": "src/rutas.go", "linea": 12, "handler": { "archivo": "src/Pedidos.go", "simbolo": "PedidosHandler.Crear" } }],
 *   "llamadas":     [{ "archivo": "src/api.ts", "linea": 30, "metodo": "GET", "ruta": "/pedidos/{id}", "base": "API_URL" }, { "archivo": "…", "linea": 9, "metodo": "POST", "ruta": "/v1/charges", "host": "api.stripe.com", "envia": { "monto": "number", "nota?": "string" }, "espera": { "id": "string" } }],
 *   "pantallas":    [{ "ruta": "/pedidos", "archivo": "src/rutas.tsx", "linea": 8, "componente": { "archivo": "…", "simbolo": "Pedidos" } }],
 *   "navegaciones": [{ "archivo": "…", "linea": 14, "desde": "PedidosPage.irAlDetalle", "ruta": "/pedidos/{id}", "tipo": "navega" }],
 *   "eventos":      [{ "archivo": "…", "linea": 50, "nombre": "pago.confirmado", "direccion": "publica" }, { "archivo": "…", "linea": 61, "nombre": "pago.rechazado", "constante": "PAGO_FALLIDO", "direccion": "consume" }],
 *   "importa":      [{ "archivo": "lib/pedidos_page.dart", "importa": ["lib/api/pedidos.dart"] }],
 *   "componentes":  [{ "archivo": "lib/src/boton.dart", "nombre": "BotonPrimario", "linea": 12 }],
 *   "usos":         [{ "archivo": "lib/pedidos_page.dart", "linea": 40, "paquete": "empresa_ui", "simbolo": "BotonPrimario", "desde": "PedidosPage.build" }],
 *   "accesos":      [{ "archivo": "src/repo.go", "linea": 33, "tabla": "pedidos", "verbo": "escribe", "columnas": ["estado", "total"] }],
 *   "efectos":      [{ "archivo": "src/mail.go", "linea": 41, "categoria": "mail", "servicio": "SMTP", "dependencia": "net/smtp", "llamada": "smtp.SendMail", "env": ["SMTP_HOST"] }],
 *   "esquema":      [{ "tabla": "pedidos", "archivo": "src/models.go", "linea": 5, "columnas": [{ "nombre": "id", "tipo": "int", "pk": true }, { "nombre": "nota", "tipo": "text", "nulo": true }] }],
 *   "envuelve":     [{ "nombre": "RequireAuth", "rol": "guarda", "archivo": "src/mw.go", "linea": 14, "simbolo": "RequireAuth", "ruta": "/admin/*" }],
 *   "quitar":       [{ "tipo": "llamada", "archivo": "src/api.ts", "linea": 30 }, { "tipo": "efecto", "archivo": "src/x.ts", "linea": 12 }, { "tipo": "envuelve", "nombre": "cors" }, { "tipo": "si_falla", "archivo": "src/svc.go", "desde": "Svc.Crear", "linea": 31 }, { "tipo": "pantalla", "ruta": "/{path}/config" }, { "tipo": "endpoint", "metodo": "GET", "ruta": "/debug" }]
 * }
 * ```
 *
 * Un extractor también corrige lo que el parser leyó mal: una llamada en una línea reemplaza a las que el parser dejó en
 * esa misma línea (con o sin ruta), una pantalla con una ruta que ya existe le reemplaza el componente y las envolturas,
 * `esquema` reemplaza las columnas que un parser haya leído para esa tabla (un ORM que FlowBrain no conoce, una convención
 * de nombres propia), y `quitar` borra lo que el parser inventó (una llamada, una pantalla, una navegación, un endpoint, un
 * acceso a una tabla o un evento).
 *
 * `efectos` son las llamadas a sistemas externos (SDKs, librerías que ejecutan algo, APIs de terceros): `categoria` es
 * una de `mail`, `almacenamiento`, `pagos`, `mensajeria`, `cache`, `ia`, `http_externo` o `libreria`; `servicio` el
 * proveedor (`SMTP`, `AWS S3`, un host). Uno en una línea donde el parser dejó otro lo reemplaza (lo clasifica o lo
 * corrige); `quitar` con `tipo: "efecto"` borra lo que el parser tomó por un efecto y no lo es.
 *
 * Ejecutores genéricos (despacho dinámico): una llamada sobre un parámetro tipado con una interfaz, una clase abstracta o
 * un callable con varias implementaciones (`useCase.execute()`, `handler.Handle()`, `mediator.Send()`, `strategy.apply()`)
 * no va a todas: va a la que le pasa cada llamador. El extractor lo dice con `despacho` en las invocaciones del ejecutor
 * a cada candidata (`por`: el índice del parámetro, `0`, o un campo de él, `0.useCase`; `?` si no se puede saber) y con
 * `liga` en cada llamada al ejecutor (`a`: las clases que pasa, `archivo#Clase`, o una cadena con sus bases; `de`: lo que
 * le pasaron a él en ese parámetro). El recorrido sigue solo la candidata ligada; sin ligadura, deja un aviso. Una
 * invocación del parser que abre un despacho a todas se corrige con su `despacho` o se borra con `quitar`
 * (`{ "tipo": "invocacion", "archivo": "…", "desde": "Ejecutor", "hacia": "Otra.execute", "linea": 9 }`).
 *
 * Camino de error (`si_falla`): una invocación con `"si_falla": true` solo ocurre si algo falla (dentro de un `catch`,
 * `except`, `rescue`, un `.catch(cb)`, un `if err != nil`, un manejador de errores registrado): no es un paso del flujo,
 * el recorrido y la trazabilidad la informan aparte, como lo que hace el método si falla. Los parsers la marcan solos
 * (TS/JS y PHP por su árbol; Python, Go, Java/Kotlin, C#, Ruby por texto, también en las invocaciones de un extractor
 * que no digan nada); `"si_falla": true` marca lo que no reconocen (un `Result`/`Either`, un `rescue_from`, un
 * middleware de errores por convención) y `"si_falla": false` o `quitar` con `tipo: "si_falla"` (`archivo` del
 * llamador, con `desde`, `hacia` y `linea` opcionales) devuelve al flujo lo que se marcó de más.
 *
 * Envoltura (`envuelve`): lo que corre antes o alrededor del handler de un endpoint (middleware, guardas, interceptores,
 * pipes de validación, filtros, decoradores) no es un paso del flujo: es la cadena que envuelve al endpoint. El lector
 * por texto (`envuelve.ts`) la saca del registro en los frameworks comunes de JS/TS, PHP, Python, Java/Kotlin, C#, Go y
 * Ruby; `envuelve` declara lo que no ve (otro lenguaje, un registro dinámico, un `plug` de Phoenix): `nombre`, dónde
 * se registra (`archivo`, `linea`), `rol` (`guarda`, `validacion`, `log`, `manejo_errores`, `cors`, `parseo`, `limite`,
 * `seguridad`, `cache`, `transaccion`, `middleware`; sin él, por el nombre), `simbolo` con su código si es del repo, y a
 * qué endpoints: `metodo` y `ruta` (con `*` al final, un prefijo); sin `ruta`, a todos los del paquete. `alcance`
 * (`global`, `grupo`, `clase`, `ruta`) ordena la cadena. `quitar` con `tipo: "envuelve"` y `nombre` (y `metodo`/`ruta`
 * opcionales) saca una que el texto leyó de más.
 *
 * `referencias` son los tipos, interfaces, enums, clases o constantes que nombra un símbolo (en su firma o su cuerpo),
 * sin llamarlos: con eso `riesgo` sigue un cambio en un tipo o una constante hasta quienes lo usan.
 *
 * `componentes` son los componentes de interfaz que exporta una librería (un sistema de diseño) y `usos`, los que un
 * archivo toma de otro paquete (`paquete` es el nombre con el que se publica, el de su manifiesto); con eso las pantallas
 * se unen a los componentes que dibujan, también entre repos y entre cerebros. `desde` es el símbolo que lo usa.
 *
 * `handler` en un endpoint dice qué método lo atiende cuando la ruta se declara en otro lugar (`r.GET("/x", h.Crear)`):
 * el recorrido y la traza arrancan ahí. `desde` en una navegación es el símbolo que navega (`Clase.metodo` o función);
 * también se acepta la ruta de la pantalla desde la que se navega. `host` en una llamada la manda a ese sistema
 * (externo o propio) en vez de resolverla por la ruta. Solo se corrige lo que vino de
 * un parser: lo que sumó otro extractor no se toca.
 */
export const CARPETA_EXTRACTORES = "extractors";
/** Una ruta declarada por un extractor, en la forma de las del parser: sin query ni fragmento, `:id` → `{id}`, sin barra final. */
const rutaNormal = (ruta: string) => normalizarRuta(ruta.replace(/[?#].*$/, ""));

export const RUTA_INFORME_EXTRACTORES = (repo: string) => `_build/extractors/${repo}.json`;
/** Hash de cada extractor aprobado en esta máquina. En `_build/`, que no se versiona: un clon nuevo no trae aprobaciones. */
export const RUTA_APROBADOS = "_build/extractores-aprobados.json";
/** Última salida de cada extractor aprobado que corrió: se reusa (validada de nuevo) mientras uno cambiado espera aprobación. */
const RUTA_SALIDA_PREVIA = (repo: string, nombre: string) => `_build/extractors/${repo}/${nombre}.salida.json`;
/** Variable que acepta correr extractores sin sandbox (Linux, Windows, macOS sin `sandbox-exec`). */
export const ENV_SIN_SANDBOX = "FLOWBRAIN_EXTRACTORES_SIN_SANDBOX";

/**
 * Cómo se corren los extractores en un indexado.
 *
 * - `aprobar`: quien indexa acaba de escribir o revisar los extractores (`--approve-extractors`, el flujo de
 *   `/flowbrain-study`): los nuevos o cambiados se aprueban (se guarda su hash) y corren.
 * - `automatico`: indexado que nadie mira (`sync`, `serve --sync` desde el MCP). Uno sin aprobar nunca corre, aunque
 *   venga `aprobar`: así un extractor que llega con un `git pull` no se ejecuta en la próxima consulta.
 * - `plataforma` y `env`: para los tests (por defecto, los del proceso).
 */
export interface OpcionesExtractores {
  aprobar?: boolean;
  automatico?: boolean;
  plataforma?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}

interface Aprobacion {
  sha256: string;
  /** Se aceptó correrlo sin sandbox (fuera de macOS). */
  sinSandbox?: true;
}
type Aprobados = Record<string, Aprobacion>;

export const hashExtractor = (contenido: string | Buffer) => createHash("sha256").update(contenido).digest("hex");
const claveAprobacion = (repoId: string, nombre: string) => `${repoId}/${nombre}`;

async function leerAprobados(raizBrain: string): Promise<Aprobados> {
  try {
    const j = JSON.parse(await readFile(join(raizBrain, RUTA_APROBADOS), "utf8")) as { aprobados?: Aprobados };
    return j.aprobados && typeof j.aprobados === "object" ? j.aprobados : {};
  } catch {
    return {};
  }
}
async function escribirAprobados(raizBrain: string, aprobados: Aprobados): Promise<void> {
  const ruta = join(raizBrain, RUTA_APROBADOS);
  await mkdir(dirname(ruta), { recursive: true });
  const orden = Object.fromEntries(Object.keys(aprobados).sort(cmp).map((k) => [k, aprobados[k]!]));
  await escribirAtomico(ruta, JSON.stringify({ aprobados: orden }, null, 2) + "\n");
}

const esPrograma = (n: string) => !!INTERPRETES[n.slice(n.lastIndexOf("."))] && !n.startsWith(".") && !n.startsWith("_");

/** Un extractor del brain y si su contenido actual está aprobado en esta máquina. */
export interface EstadoExtractor {
  repo: string;
  nombre: string;
  /** Relativa al brain: `extractors/<repo>/<nombre>`. */
  ruta: string;
  sha256: string;
  aprobado: boolean;
  /** Ya estaba aprobado, pero con otro contenido: cambió desde la aprobación. */
  cambiado: boolean;
  sinSandbox: boolean;
}

/** Los extractores de un brain (de todos sus repos, o de `repo`), con su estado de aprobación. */
export async function listarExtractores(raizBrain: string, repo?: string): Promise<EstadoExtractor[]> {
  const aprobados = await leerAprobados(raizBrain);
  const base = join(raizBrain, CARPETA_EXTRACTORES);
  const repos = repo ? [repo] : (await readdir(base, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name).sort(cmp);
  const out: EstadoExtractor[] = [];
  for (const r of repos) {
    for (const nombre of (await readdir(join(base, r)).catch(() => [] as string[])).filter(esPrograma).sort(cmp)) {
      const sha256 = hashExtractor(await readFile(join(base, r, nombre)));
      const a = aprobados[claveAprobacion(r, nombre)];
      out.push({ repo: r, nombre, ruta: `${CARPETA_EXTRACTORES}/${r}/${nombre}`, sha256, aprobado: a?.sha256 === sha256, cambiado: !!a && a.sha256 !== sha256, sinSandbox: a?.sha256 === sha256 && a.sinSandbox === true });
    }
  }
  return out;
}

/**
 * Aprueba el contenido actual de los extractores (todos, los de `repo` o uno por `ruta`): guarda su sha256 en
 * `_build/extractores-aprobados.json`. Con `sinSandbox`, además acepta correrlos sin sandbox fuera de macOS.
 * Devuelve lo que quedó aprobado.
 */
export async function aprobarExtractores(raizBrain: string, opciones: { repo?: string; rutas?: string[]; sinSandbox?: boolean } = {}): Promise<EstadoExtractor[]> {
  const todos = await listarExtractores(raizBrain, opciones.repo);
  const elegidos = opciones.rutas?.length ? todos.filter((e) => opciones.rutas!.some((r) => r === e.ruta || r === `${e.repo}/${e.nombre}` || r === e.nombre)) : todos;
  if (!elegidos.length) return [];
  const aprobados = await leerAprobados(raizBrain);
  for (const e of elegidos) aprobados[claveAprobacion(e.repo, e.nombre)] = { sha256: e.sha256, ...(opciones.sinSandbox || (e.sinSandbox && aprobados[claveAprobacion(e.repo, e.nombre)]?.sha256 === e.sha256) ? { sinSandbox: true as const } : {}) };
  await escribirAprobados(raizBrain, aprobados);
  return elegidos.map((e) => ({ ...e, aprobado: true, cambiado: false, sinSandbox: opciones.sinSandbox === true || e.sinSandbox }));
}

const INTERPRETES: Record<string, string> = { ".mjs": "node", ".js": "node", ".cjs": "node", ".py": "python3", ".sh": "sh", ".rb": "ruby", ".php": "php" };
const TIEMPO_MS = 180_000;
const TIPOS = ["simbolos", "invocaciones", "referencias", "endpoints", "llamadas", "pantallas", "navegaciones", "accesos", "esquema", "eventos", "importa", "componentes", "usos", "efectos", "envuelve", "quitar"] as const;
type Tipo = (typeof TIPOS)[number];

export interface InformeExtractor {
  extractor: string;
  /** Lo que tardó en esta corrida: solo en memoria (el informe en disco no lo guarda, para no reescribirlo si nada cambió). */
  ms?: number;
  /** No corrió, tardó demasiado o no imprimió un JSON: no aportó nada. */
  error?: string;
  aceptados: Record<Tipo, number>;
  rechazados: number;
  /** Los primeros motivos de rechazo, para corregir el extractor. */
  motivos: string[];
  /** Accesos con `soloColumnas` que no encontraron un acceso del índice al que sumarse. */
  omitidos?: number;
  /** Total aceptado en la corrida anterior, y si esta vez devolvió bastante menos: revisar. */
  antes?: number;
  caida?: true;
  /**
   * No se ejecutó: `sin_aprobar` (nuevo o cambiado desde que se aprobó) o `sin_sandbox` (fuera de macOS, sin la
   * aceptación explícita). `aviso` dice cómo destrabarlo.
   */
  bloqueado?: "sin_aprobar" | "sin_sandbox";
  aviso?: string;
  /** No corrió, pero se usó la última salida de una versión aprobada (validada contra el código de hoy). */
  previa?: true;
}

/**
 * macOS: el extractor corre bajo `sandbox-exec` con un perfil cerrado (`deny default`, ver `perfilSandbox`): sin red, sin
 * escribir fuera de un directorio temporal propio, sin leer el home fuera del repo y sin lanzar otros programas que su
 * intérprete. En otros sistemas no hay sandbox: corre (solo con la aceptación explícita, ver `OpcionesExtractores`) con
 * el entorno recortado (sin variables del usuario) y el mismo tope de tiempo.
 */
const ejecutar = promisify(execFile);

const haySandbox = (plataforma: NodeJS.Platform) => plataforma === "darwin" && existsSync("/usr/bin/sandbox-exec");
/** Si en este sistema los extractores corren aislados (solo macOS, con `sandbox-exec`). */
export const haySandboxEnEsteSistema = () => haySandbox(process.platform);

/** La ruta real (sin enlaces simbólicos): el sandbox compara contra ella (`/tmp` es `/private/tmp`, `/var` es `/private/var`). */
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
/** El programa `cmd` tal como lo encuentra el PATH (o null). */
function enPath(cmd: string, path: string): string | null {
  for (const d of path.split(":").filter(Boolean)) {
    const p = join(d, cmd);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {
      // sigue buscando
    }
  }
  return null;
}
/** Carpetas del sistema que se leen enteras: bibliotecas, frameworks, el caché de dyld y los intérpretes instalados. */
const LECTURA_SISTEMA = ["/usr", "/System", "/Library", "/bin", "/sbin", "/opt/homebrew", "/usr/local", "/private/var/db/timezone", "/private/var/db/dyld"];
/** Dispositivos que un intérprete abre al arrancar (entropía, la salida descartada). */
const DISPOSITIVOS = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/fd", "/dev/stdin", "/dev/stdout", "/dev/stderr", "/dev/dtracehelper"];
/**
 * Lo que puede ejecutar un extractor `.sh`: `/bin/sh` en macOS es un lanzador que ejecuta el shell de
 * `/private/var/select/sh` (bash), y un script de shell sin herramientas de texto no lee nada. Se permiten solo las que
 * leen y transforman texto; nada que hable por la red (`curl`, `nc`, `ssh`), compile o cambie permisos. Los demás
 * intérpretes no lanzan nada más que a sí mismos.
 */
const HERRAMIENTAS_SH = ["bash", "sh", "zsh", "dash", "cat", "grep", "egrep", "fgrep", "sed", "awk", "find", "head", "tail", "wc", "sort", "uniq", "tr", "cut", "xargs", "printf", "echo", "test", "[", "basename", "dirname", "ls", "expr", "paste", "comm", "join", "nl", "rev", "true", "false", "jq", "realpath", "readlink", "env"];
/**
 * Argumentos que un intérprete necesita para arrancar dentro del sandbox: el Ruby del sistema, con RubyGems, arma
 * `RbConfig` ejecutando `uname`, `xcode-select` y `xcrun` por un shell; sin gems usa solo la biblioteca estándar.
 */
const ARGS_SANDBOX: Record<string, string[]> = { ruby: ["--disable-gems"] };
/** Secretos del usuario que nunca se leen, aunque caigan bajo algo permitido (un intérprete instalado en el home). */
const SECRETOS_HOME = [".ssh", ".aws", ".config", ".gnupg", "Library/Keychains", ".netrc", ".npmrc", ".pypirc", ".docker", ".kube", ".git-credentials", ".zsh_history", ".bash_history"];
/** Un intérprete instalado en una carpeta propia (nvm, pyenv, el framework de Python): se lee y ejecuta entera. */
const prefijoPropio = (p: string) => {
  const pre = dirname(dirname(p));
  return LECTURA_SISTEMA.includes(pre) || pre === "/" || pre.split("/").filter(Boolean).length < 3 ? null : pre;
};
const sb = (p: string) => JSON.stringify(p);

/**
 * El perfil de sandbox de macOS con el que corre un extractor. Cerrado por defecto (`deny default`; en SBPL gana la
 * última regla que coincide, por eso las negaciones van al final):
 *
 * - lee: el repo que se indexa, el propio extractor, las carpetas del sistema (`LECTURA_SISTEMA`), la carpeta del
 *   intérprete y la de `process.execPath` si no son del sistema (`~/.nvm/versions/node/vX`, el framework de Python), su
 *   directorio temporal y los dispositivos de `DISPOSITIVOS`; de lo demás solo los metadatos (para resolver rutas);
 * - escribe: solo `/dev/null` (y los descriptores de la salida) y su directorio temporal;
 * - ejecuta: solo su intérprete (y, para `.sh`, las herramientas de `HERRAMIENTAS_SH`), puede hacer `fork` y leer
 *   `sysctl`; ningún servicio de mach salvo los que el sistema necesita para resolver usuarios y la zona horaria;
 * - niega aunque algo de arriba lo permita: la red, los secretos del home (`SECRETOS_HOME`, también sus metadatos) y
 *   los archivos de entorno reales (`.env`, `.env.local`, `.env.production`, `env.prod`…; `.env.example` sí se lee).
 */
export function perfilSandbox(o: { interprete: string; extractor: string; repo: string; tmp: string; home?: string; nombre?: string; execPath?: string }): string {
  const interp = [o.interprete, real(o.interprete)];
  const prefijos = [...new Set([...interp, ...(o.execPath ? [real(o.execPath)] : [])].map(prefijoPropio).filter((p): p is string => !!p))];
  const lee = [...LECTURA_SISTEMA, ...prefijos, real(o.repo), real(o.tmp)];
  const exec = [...new Set(interp)].map((p) => `(literal ${sb(p)})`);
  // El intérprete puede ser un lanzador que ejecuta su binario real (el `python3.x` del framework ejecuta Python.app).
  for (const p of prefijos.filter((p) => interp.some((i) => i.startsWith(p + "/")))) exec.push(`(subpath ${sb(p)})`);
  if (o.nombre === "sh") for (const h of HERRAMIENTAS_SH) for (const d of ["/bin", "/usr/bin", "/opt/homebrew/bin", "/usr/local/bin"]) exec.push(`(literal ${sb(`${d}/${h}`)})`);
  const home = o.home ? real(o.home) : null;
  return [
    "(version 1)",
    "(deny default)",
    "(allow process-fork)",
    "(allow signal (target same-sandbox))",
    "(allow sysctl-read)",
    "(allow process-info* (target self))",
    '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.notification_center") (global-name "com.apple.system.logger"))',
    "(allow file-read-metadata)",
    `(allow file-read* (literal "/") (literal "/private/var/select/sh") ${lee.map((p) => `(subpath ${sb(p)})`).join(" ")} (literal ${sb(real(o.extractor))}) ${DISPOSITIVOS.map((p) => `(subpath ${sb(p)})`).join(" ")})`,
    `(allow file-write* ${DISPOSITIVOS.map((p) => `(subpath ${sb(p)})`).join(" ")} (subpath ${sb(real(o.tmp))}))`,
    `(allow file-ioctl ${DISPOSITIVOS.map((p) => `(subpath ${sb(p)})`).join(" ")})`,
    `(allow process-exec ${exec.join(" ")})`,
    "(deny network*)",
    ...(home ? [`(deny file-read* ${SECRETOS_HOME.map((s) => `(subpath ${sb(join(home, s))})`).join(" ")})`] : []),
    '(deny file-read-data (regex #"/\\.env$") (regex #"/\\.env\\.(local|prod|production|development|dev|staging|stage|test|qa)(\\.local)?$") (regex #"/env\\.(prod|production|local)$"))',
  ].join("\n");
}

async function correr(archivo: string, repo: RepoFuente, sandbox: boolean): Promise<string> {
  const ext = archivo.slice(archivo.lastIndexOf("."));
  const path = process.env["PATH"] ?? "/usr/bin:/bin";
  const nombre = INTERPRETES[ext]!;
  if (!sandbox) {
    const env = { PATH: path, LANG: "C.UTF-8", FLOWBRAIN_REPO: repo.raiz };
    const { stdout } = await ejecutar(nombre, [archivo, repo.raiz], { cwd: repo.raiz, env, timeout: TIEMPO_MS, maxBuffer: 256 * 1024 * 1024 });
    return stdout;
  }
  // Con sandbox, el intérprete va por su ruta absoluta (el perfil solo deja ejecutar esa) y con un temporal propio.
  const interprete = enPath(nombre, path);
  if (!interprete) throw new Error(`interpreter not found in PATH: ${nombre} (needed to run ${archivo.slice(archivo.lastIndexOf("/") + 1)})`);
  const tmp = await mkdtemp(join(tmpdir(), "flowbrain-extractor-"));
  try {
    const perfil = perfilSandbox({ interprete, extractor: archivo, repo: repo.raiz, tmp, home: homedir(), nombre, execPath: process.execPath });
    const env = { PATH: path, LANG: "C.UTF-8", FLOWBRAIN_REPO: repo.raiz, TMPDIR: tmp + "/", HOME: tmp, PYTHONDONTWRITEBYTECODE: "1" };
    const { stdout } = await ejecutar("/usr/bin/sandbox-exec", ["-p", perfil, interprete, ...(ARGS_SANDBOX[nombre] ?? []), archivo, repo.raiz], { cwd: repo.raiz, env, timeout: TIEMPO_MS, maxBuffer: 256 * 1024 * 1024 });
    return stdout;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

const esTexto = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const esLinea = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const lista = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const VERBOS: Record<string, "lee_de" | "escribe_en"> = { lee: "lee_de", lee_de: "lee_de", read: "lee_de", escribe: "escribe_en", escribe_en: "escribe_en", write: "escribe_en" };

// ---------- Lo citado tiene que decir lo que el dato afirma ----------
/** Cuántas líneas después de la citada se miran (un decorador arriba de la declaración, una llamada partida en dos). */
const VENTANA = 2;
/** Sin mayúsculas ni separadores: `order_items`, `orderItems` y `OrderItems` son lo mismo. */
const compacto = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Palabras de un texto: identificadores partidos por camelCase y por separadores, en minúsculas (`HttpGet` → http, get). */
const palabras = (t: string) =>
  t
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const CONSTRUCTORES = new Set(["constructor", "__init__", "init", "new", "initialize", "<init>", "__construct"]);
/** El nombre corto de un símbolo (`Clase.metodo` → `metodo`); en un constructor, también el de la clase. */
function nombresCortos(simbolo: string): string[] {
  const partes = simbolo.split(/::|[.#:/\\]/).filter(Boolean);
  const corto = partes[partes.length - 1] ?? simbolo;
  return CONSTRUCTORES.has(corto.toLowerCase()) && partes.length > 1 ? [corto, partes[partes.length - 2]!] : [corto];
}
/** Formas razonables de una tabla o un modelo: sin esquema (`public.x`), sin prefijo `tbl_`, en singular. */
function formasDeTabla(nombre: string): string[] {
  const base = (nombre.split(".").pop() ?? nombre).replace(/^(tbl|tb)_/i, "");
  const c = compacto(base);
  const singular = c.endsWith("ies") ? c.slice(0, -3) + "y" : c.endsWith("ses") || c.endsWith("xes") || c.endsWith("ches") || c.endsWith("shes") || c.endsWith("ones") || c.endsWith("res") ? c.slice(0, -2) : c.endsWith("s") ? c.slice(0, -1) : c;
  // `pedidos` → `pedido`; `ciudades` → `ciudade` y `ciudad`: alcanza con que alguna aparezca.
  const sinEs = c.endsWith("es") ? c.slice(0, -2) : c;
  return [...new Set([c, singular, sinEs].filter((f) => f.length >= 2))];
}
/** Segmentos literales de una ruta (sin parámetros), partidos también por `.` (`/pedidos.crear` de tRPC). */
const literalesDeRuta = (ruta: string) =>
  ruta
    .split("/")
    .filter((s) => s && !/^[{:<*[$]/.test(s))
    .flatMap((s) => s.split("."))
    .filter((s) => compacto(s).length > 0);
/** El texto nombra un token: comparación sin mayúsculas ni separadores. */
const nombra = (texto: string, token: string) => compacto(token).length > 0 && compacto(texto).includes(compacto(token));

/** Una ruta que se arma con parámetros (`/pedidos/{id}`, `/pedidos/:id`, `/[slug]`). */
const RUTA_ARMADA = /[{:[*$<]/;
/** Lo que navega cuando la ruta se arma en otra parte: `navigate(destino)`, `router.push(url)`, `<Link to={...}>`. */
const METODOS_NAVEGACION = ["navigate", "navigation", "push", "replace", "go", "redirect", "href", "link", "router", "location"];
const RUTA_PARAM = /^(\?|\d+(\.[A-Za-z_$][\w$]*)*)$/;
/** `despacho` de una invocación de un extractor: `undefined` si no vino, `false` si vino mal. */
function despachoDe(v: unknown, hacia: string): Despacho | undefined | false {
  if (v === undefined) return undefined;
  const d = v as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || !esTexto(d["por"]) || !RUTA_PARAM.test(d["por"])) return false;
  const miembro = hacia.slice(hacia.lastIndexOf(".") + 1);
  return { por: d["por"], abstracto: esTexto(d["abstracto"]) ? d["abstracto"] : miembro, candidatos: 0, llamada: esTexto(d["llamada"]) ? d["llamada"].slice(0, 80) : `${d["por"]}.${miembro}` };
}
/** `liga` de una invocación de un extractor: clases como `archivo#Clase` (o su cadena de bases), o el parámetro del llamador. */
function ligaDe(v: unknown): Liga[] | undefined | false {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) return false;
  const out: Liga[] = [];
  for (const l of v as Array<Record<string, unknown>>) {
    if (!l || typeof l !== "object" || !esTexto(l["por"]) || !RUTA_PARAM.test(l["por"]) || l["por"] === "?") return false;
    if (Array.isArray(l["a"])) {
      const a = (l["a"] as unknown[]).map((c) => (typeof c === "string" ? [c] : Array.isArray(c) ? c : null));
      if (!a.length || a.some((c) => !c || !c.length || c.some((k) => !esTexto(k) || !k.includes("#")))) return false;
      out.push({ por: l["por"], a: a as string[][] });
    } else if (esTexto(l["de"]) && RUTA_PARAM.test(l["de"]) && l["de"] !== "?") out.push({ por: l["por"], de: l["de"] });
    else return false;
  }
  return out.length ? out : undefined;
}

/** Corre los extractores de `repoId` y suma a `x` lo que se pudo comprobar. Devuelve el informe de cada uno. */
export async function correrExtractores(raizBrain: string, repoId: string, repo: RepoFuente, x: Extraccion, opciones: OpcionesExtractores = {}): Promise<InformeExtractor[]> {
  const dir = join(raizBrain, CARPETA_EXTRACTORES, repoId);
  const programas = (await readdir(dir).catch(() => [] as string[])).filter(esPrograma).sort(cmp);
  if (!programas.length) return [];
  const env = opciones.env ?? process.env;
  const sandbox = haySandbox(opciones.plataforma ?? process.platform);
  const aceptaSinSandbox = env[ENV_SIN_SANDBOX] === "1" || env[ENV_SIN_SANDBOX] === "true";
  const aprobados = await leerAprobados(raizBrain);
  let aprobadosCambiaron = false;
  const previos = await readFile(join(raizBrain, RUTA_INFORME_EXTRACTORES(repoId)), "utf8").then((t) => (JSON.parse(t) as { extractores?: InformeExtractor[] }).extractores ?? [], () => [] as InformeExtractor[]);
  const enRepo = new Set(repo.archivos);
  const textos = new Map<string, string[]>();
  const textoDe = (a: string) => textos.get(a) ?? textos.set(a, readFileSync(join(repo.raiz, a), "utf8").split("\n")).get(a)!;
  const lineasDe = (a: string) => textoDe(a).length;
  const informes: InformeExtractor[] = [];
  // Lo que vino de los parsers: es lo único que un extractor puede corregir o quitar.
  const delParser = { llamadas: new Set(x.llamadas), pantallas: new Set(x.pantallas), navegaciones: new Set(x.navegaciones), endpoints: new Set(x.endpoints), tablas: new Set(x.tablas), eventos: new Set(x.eventos ?? []), efectos: new Set(x.efectos ?? []) };
  /** Campos que el parser vio en una línea que un extractor corrige, para no perderlos al reemplazar la llamada. */
  const camposPrevios = new Map<string, CamposLlamada>();
  /** Líneas que algún extractor ya corrigió: la segunda llamada en la misma línea se suma a la primera. */
  const corregidas = new Set<string>();

  for (const nombre of programas) {
    const inf: InformeExtractor = { extractor: nombre, ms: 0, aceptados: Object.fromEntries(TIPOS.map((t) => [t, 0])) as Record<Tipo, number>, rechazados: 0, motivos: [] };
    informes.push(inf);
    const ruta = `${CARPETA_EXTRACTORES}/${repoId}/${nombre}`;
    const sha256 = hashExtractor(await readFile(join(dir, nombre)));
    const clave = claveAprobacion(repoId, nombre);
    // Aprobación por contenido: uno nuevo o cambiado solo corre si quien indexa a mano lo aprueba; nunca en automático.
    if (aprobados[clave]?.sha256 !== sha256 && opciones.aprobar && !opciones.automatico) {
      aprobados[clave] = { sha256 };
      aprobadosCambiaron = true;
    }
    const aprobacion = aprobados[clave]?.sha256 === sha256 ? aprobados[clave] : undefined;
    if (!aprobacion) {
      inf.bloqueado = "sin_aprobar";
      inf.aviso = opciones.automatico
        ? `extractor new or changed without approval: ${ruta}; an automatic reindex (sync, serve --sync) never runs it: approve it with \`flowbrain extractors approve\``
        : `extractor new or changed without approval: ${ruta}; approve it with \`flowbrain extractors approve\` (or index with --approve-extractors)`;
    } else if (!sandbox && !aceptaSinSandbox && !aprobacion.sinSandbox) {
      inf.bloqueado = "sin_sandbox";
      inf.aviso = `extractor ${ruta} did not run: there is no sandbox on this system (only macOS has one) and it would run with network and disk access; accept that with ${ENV_SIN_SANDBOX}=1 or \`flowbrain extractors approve --without-sandbox\``;
    }
    const t0 = Date.now();
    let salida: Record<string, unknown>;
    if (inf.bloqueado) {
      // Lo que ya había: la última salida de una versión aprobada, que se valida igual contra el código de hoy.
      const previa = await readFile(join(raizBrain, RUTA_SALIDA_PREVIA(repoId, nombre)), "utf8").then((t) => (JSON.parse(t) as { salida?: Record<string, unknown> }).salida, () => undefined);
      if (!previa || typeof previa !== "object") continue;
      salida = previa;
      inf.previa = true;
    } else {
      try {
        salida = JSON.parse(await correr(join(dir, nombre), repo, sandbox)) as Record<string, unknown>;
      } catch (e) {
        inf.ms = Date.now() - t0;
        // Lo que dijo el programa (las últimas líneas: ahí está el error de una traza de Python o de Ruby); si no dijo
        // nada, el mensaje del proceso sin el comando (que con sandbox lleva el perfil entero).
        const err = ((e as { stderr?: string }).stderr ?? "").trim().split("\n").filter((l) => l.trim());
        const msj = (e as Error).message.replace(/^Command failed: [^\n]*\n?/, "").split("\n").slice(0, 3).join(" ") || (e as Error).message;
        inf.error = (err.length ? err.slice(-3).join(" ") : msj).slice(0, 300);
        continue;
      }
      if (salida && typeof salida === "object") {
        const destino = join(raizBrain, RUTA_SALIDA_PREVIA(repoId, nombre));
        await escribirAtomico(destino, JSON.stringify({ sha256, salida })).catch(() => undefined);
      }
    }
    inf.ms = Date.now() - t0;
    const rechazar = (tipo: Tipo, d: unknown, motivo: string) => {
      inf.rechazados++;
      if (inf.motivos.length < 15) inf.motivos.push(`${tipo}: ${motivo} — ${JSON.stringify(d).slice(0, 140)}`);
    };
    /** El dato cita un archivo del repo y una línea que existe y no está en blanco. */
    const cita = (archivo: unknown, linea: unknown): string | null =>
      !esTexto(archivo) || !enRepo.has(archivo)
        ? "el archivo no existe en el repo"
        : !esLinea(linea) || linea > lineasDe(archivo)
          ? "la línea no existe en ese archivo"
          : !(textoDe(archivo)[linea - 1] ?? "").trim()
            ? `la línea ${linea} está en blanco: no puede ser la evidencia (¿líneas corridas? calculalas leyendo el código, no las dejes fijas)`
            : null;
    /** Solo que el archivo y la línea existan: `quitar` señala lo que leyó un parser, no afirma nada nuevo. */
    const existe = (archivo: unknown, linea: unknown): string | null =>
      !esTexto(archivo) || !enRepo.has(archivo) ? "el archivo no existe en el repo" : !esLinea(linea) || linea > lineasDe(archivo) ? "la línea no existe en ese archivo" : null;
    /** El texto citado: la línea y hasta `VENTANA` siguientes, sin pasar de `fin`. */
    const citado = (archivo: string, linea: number, fin?: number) => textoDe(archivo).slice(linea - 1, Math.min(linea + VENTANA, fin ?? Infinity, lineasDe(archivo))).join("\n");
    /** Lo citado dice alguno de los tokens; si no, el motivo del rechazo. */
    const dice = (archivo: string, linea: number, tokens: string[], que: string, fin?: number): string | null => {
      const t = citado(archivo, linea, fin);
      return tokens.some((k) => nombra(t, k)) ? null : `en la línea ${linea} no aparece ${que} (${[...new Set(tokens)].map((k) => `«${k}»`).join(" ni ")}): la cita no dice lo que afirma (¿líneas corridas?)`;
    };
    /** Un endpoint o una llamada: la ruta, su último segmento literal (en una llamada, cualquiera) o el método HTTP. */
    const diceRuta = (archivo: string, linea: number, metodo: string, ruta: string, cualquiera: boolean, extra: string[] = []): string | null => {
      const t = citado(archivo, linea);
      const lits = literalesDeRuta(ruta);
      const segs = cualquiera ? lits : lits.slice(-1);
      if (t.includes(ruta) || segs.some((k) => nombra(t, k)) || extra.some((k) => nombra(t, k)) || palabras(t).includes(metodo.toLowerCase())) return null;
      return `en la línea ${linea} no aparece la ruta ${ruta} (${segs.length ? segs.map((k) => `«${k}»`).join(", ") + " o " : ""}el método ${metodo.toUpperCase()}): la cita no dice lo que afirma (¿líneas corridas?)`;
    };
    /** Dónde termina el símbolo más chico que contiene la línea (si se conoce su rango): la cita no lo pasa. */
    const finDe = (archivo: string, linea: number): number | undefined => {
      const fines = (x.archivos.find((f) => f.ruta === archivo)?.simbolos ?? []).filter((s) => s.fin !== undefined && s.linea <= linea && linea <= s.fin).map((s) => s.fin!);
      return fines.length ? Math.min(...fines) : undefined;
    };
    /**
     * Una pantalla o una navegación: la ruta entera, su último segmento literal o, si se dan, otros nombres (el
     * componente de la pantalla; el método de navegación cuando la ruta se arma con parámetros).
     */
    const diceDestino = (archivo: string, linea: number, ruta: string, nombres: string[], metodos: string[], que: string): string | null => {
      const t = citado(archivo, linea, finDe(archivo, linea));
      const segs = literalesDeRuta(ruta).slice(-1);
      // Los métodos de navegación son palabras enteras (`go` no vale dentro de `category`); lo demás, como en el resto.
      if (t.includes(ruta) || [...segs, ...nombres].some((k) => nombra(t, k)) || metodos.some((k) => palabras(t).includes(k))) return null;
      const opciones = [...segs, ...nombres, ...(metodos.length ? ["a navigation method"] : [])].map((k) => `«${k}»`);
      return `en la línea ${linea} no aparece ${que} ${ruta}${opciones.length ? ` (${opciones.join(" ni ")})` : ""}: la cita no dice lo que afirma (¿líneas corridas?)`;
    };
    /** Una línea de algún archivo del repo nombra a la vez la constante y el evento (la declaración de la constante). */
    const constanteNombra = (constante: string, nombre: string) => [...enRepo].some((a) => textoDe(a).some((l) => l.includes(constante) && l.includes(nombre)));
    const archivoDe = (ruta: string) => {
      let a = x.archivos.find((f) => f.ruta === ruta);
      if (!a) {
        a = { lenguaje: ruta.slice(ruta.lastIndexOf(".") + 1), ruta, simbolos: [] };
        x.archivos.push(a);
      }
      return a;
    };
    const simbolo = (ruta: unknown, nombreS: unknown) => (esTexto(ruta) && esTexto(nombreS) ? x.archivos.find((f) => f.ruta === ruta)?.simbolos.find((s) => s.nombre === nombreS) : undefined);

    for (const d of lista(salida["simbolos"])) {
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!esTexto(d["nombre"])
          ? "falta el nombre"
          : d["fin"] !== undefined && (!esLinea(d["fin"]) || d["fin"] < (d["linea"] as number) || d["fin"] > lineasDe(d["archivo"] as string))
            ? "`fin` no es una línea válida"
            : dice(d["archivo"] as string, d["linea"] as number, nombresCortos(d["nombre"]), "el nombre del símbolo", d["fin"] as number | undefined));
      if (m) {
        rechazar("simbolos", d, m);
        continue;
      }
      const a = archivoDe(d["archivo"] as string);
      const ya = a.simbolos.find((s) => s.nombre === d["nombre"]);
      // Si el parser ya lo tenía sin rango, el extractor se lo completa.
      if (ya) {
        if (ya.fin === undefined && d["fin"] !== undefined) ya.fin = d["fin"] as number;
      } else a.simbolos.push({ linea: d["linea"] as number, nombre: d["nombre"] as string, tipo: esTexto(d["tipo"]) ? d["tipo"] : "funcion", ...(d["fin"] !== undefined ? { fin: d["fin"] as number } : {}) });
      a.simbolos.sort((p, q) => p.linea - q.linea);
      inf.aceptados.simbolos++;
    }
    for (const d of lista(salida["invocaciones"])) {
      const de = d["desde"] as Record<string, unknown> | undefined, a = d["hacia"] as Record<string, unknown> | undefined;
      const s = simbolo(de?.["archivo"], de?.["simbolo"]);
      // Lo que está escrito en la línea, si no nombra al destino (un mediador por el tipo del mensaje, un bus).
      const escritas = [d["llamada"], (d["despacho"] as Record<string, unknown> | undefined)?.["llamada"]].filter(esTexto).flatMap((k) => nombresCortos(k.replace(/\(.*$/, "")));
      const m = !s
        ? "no existe el símbolo `desde` (declaralo en `simbolos`)"
        : !simbolo(a?.["archivo"], a?.["simbolo"])
          ? "no existe el símbolo `hacia` (declaralo en `simbolos`)"
          : !esLinea(d["linea"]) || d["linea"] < s.linea || d["linea"] > (s.fin ?? s.linea)
            ? "la línea no está dentro del símbolo que llama"
            : (cita(de!["archivo"], d["linea"]) ??
              dice(de!["archivo"] as string, d["linea"] as number, [...nombresCortos(a!["simbolo"] as string), ...escritas], "lo que se llama", s.fin ?? s.linea));
      if (m) {
        rechazar("invocaciones", d, m);
        continue;
      }
      const desp = despachoDe(d["despacho"], a!["simbolo"] as string), liga = ligaDe(d["liga"]);
      if (desp === false || liga === false) {
        rechazar("invocaciones", d, desp === false ? "`despacho` tiene que ser { por: \"0\" | \"0.campo\" | \"?\", llamada?, abstracto? }" : "`liga` tiene que ser [{ por, a: [\"archivo#Clase\" | [\"archivo#Clase\", \"archivo#Base\"]] } | { por, de }]");
        continue;
      }
      if (d["si_falla"] !== undefined && typeof d["si_falla"] !== "boolean") {
        rechazar("invocaciones", d, "`si_falla` tiene que ser true (la llamada solo ocurre si algo falla) o false");
        continue;
      }
      const sf = d["si_falla"] as boolean | undefined;
      const arc = archivoDe(de!["archivo"] as string);
      const ya = (arc.invoca ?? []).find((i) => i.desde === de!["simbolo"] && i.archivo === a!["archivo"] && i.simbolo === a!["simbolo"] && (!(desp || sf !== undefined) || i.linea === d["linea"]));
      // Lo que dice el extractor del despacho, de la ligadura o del camino de error corrige lo que leyó el parser en esa llamada.
      if (ya) {
        if (liga) ya.liga = liga;
        if (desp) ya.despacho = desp;
        if (sf !== undefined) ya.siFalla = sf;
      } else (arc.invoca ??= []).push({ desde: de!["simbolo"] as string, archivo: a!["archivo"] as string, simbolo: a!["simbolo"] as string, linea: d["linea"] as number, ...(desp ? { despacho: desp } : {}), ...(liga ? { liga } : {}), ...(sf !== undefined ? { siFalla: sf } : {}), extractor: true });
      if (arc.sinResolver) arc.sinResolver = arc.sinResolver.filter((r) => !(r.desde === de!["simbolo"] && r.linea === d["linea"]));
      inf.aceptados.invocaciones++;
    }
    // `candidatos` de un despacho: cuántas invocaciones comparten esa llamada (mismo llamador, línea y parámetro).
    for (const arc of x.archivos) {
      for (const i of arc.invoca ?? []) {
        if (!i.despacho) continue;
        const n = arc.invoca!.filter((j) => j.desde === i.desde && j.linea === i.linea && j.despacho?.por === i.despacho!.por).length;
        i.despacho.candidatos = Math.max(i.despacho.candidatos, n);
      }
    }
    for (const d of lista(salida["referencias"])) {
      const de = d["desde"] as Record<string, unknown> | undefined, a = d["hacia"] as Record<string, unknown> | undefined;
      const s = simbolo(de?.["archivo"], de?.["simbolo"]);
      const m = !s
        ? "no existe el símbolo `desde` (declaralo en `simbolos`)"
        : !simbolo(a?.["archivo"], a?.["simbolo"])
          ? "no existe el símbolo `hacia` (declaralo en `simbolos`)"
          : !esLinea(d["linea"]) || d["linea"] < s.linea || d["linea"] > (s.fin ?? s.linea)
            ? "la línea no está dentro del símbolo que lo nombra"
            : (cita(de!["archivo"], d["linea"]) ?? dice(de!["archivo"] as string, d["linea"] as number, nombresCortos(a!["simbolo"] as string), "lo que nombra", s.fin ?? s.linea));
      if (m) {
        rechazar("referencias", d, m);
        continue;
      }
      const arc = archivoDe(de!["archivo"] as string);
      if (!(arc.referencias ?? []).some((i) => i.desde === de!["simbolo"] && i.archivo === a!["archivo"] && i.simbolo === a!["simbolo"])) {
        (arc.referencias ??= []).push({ desde: de!["simbolo"] as string, archivo: a!["archivo"] as string, simbolo: a!["simbolo"] as string, linea: d["linea"] as number });
        arc.referencias.sort((p, q) => p.linea - q.linea || cmp(p.desde, q.desde) || cmp(p.simbolo, q.simbolo));
      }
      inf.aceptados.referencias++;
    }
    for (const d of lista(salida["endpoints"])) {
      const h = d["handler"] as Record<string, unknown> | null | undefined;
      const sh = h ? simbolo(h["archivo"], h["simbolo"]) : undefined;
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!esTexto(d["metodo"]) || !esTexto(d["ruta"]) || !d["ruta"].startsWith("/")
          ? "faltan `metodo` o `ruta` (que empiece con /)"
          : h && !sh
            ? "no existe el símbolo del `handler` (declaralo en `simbolos`)"
            : diceRuta(d["archivo"] as string, d["linea"] as number, d["metodo"], d["ruta"], false, h ? nombresCortos(h["simbolo"] as string) : []));
      if (m) {
        rechazar("endpoints", d, m);
        continue;
      }
      // Con `handler`, la evidencia del endpoint pasa al método que lo atiende (como hacen los parsers): de ahí arrancan
      // el recorrido y la traza. El paquete sigue siendo el de la declaración de la ruta.
      const donde = sh ? { archivo: h!["archivo"] as string, linea: sh.linea, declarado: { archivo: d["archivo"] as string, linea: d["linea"] as number } } : { archivo: d["archivo"] as string, linea: d["linea"] as number };
      const e = { paquete: paqueteDe(repo, d["archivo"] as string), metodo: (d["metodo"] as string).toUpperCase(), ruta: rutaNormal(d["ruta"] as string), request: esTexto(d["request"]) ? d["request"] : null, response: esTexto(d["response"]) ? d["response"] : null, ...donde, origen: "extractor" as const };
      const ya = x.endpoints.find((y) => y.paquete === e.paquete && y.metodo === e.metodo && y.ruta === e.ruta);
      // Si el parser ya lo tenía, el extractor le corrige dónde se atiende.
      // La evidencia pasa a ser la que dice el extractor: el endpoint queda con su origen.
      if (ya && sh && delParser.endpoints.has(ya)) x.endpoints[x.endpoints.indexOf(ya)] = { ...ya, ...donde, origen: "extractor" };
      else if (!ya) x.endpoints.push(e);
      inf.aceptados.endpoints++;
    }
    for (const d of lista(salida["llamadas"])) {
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!esTexto(d["metodo"]) || !esTexto(d["ruta"]) || !d["ruta"].startsWith("/")
          ? "faltan `metodo` o `ruta` (que empiece con /)"
          : diceRuta(d["archivo"] as string, d["linea"] as number, d["metodo"], d["ruta"], true, [d["base"], d["host"]].filter(esTexto)));
      if (m) {
        rechazar("llamadas", d, m);
        continue;
      }
      const l = { archivo: d["archivo"] as string, linea: d["linea"] as number, metodo: (d["metodo"] as string).toUpperCase(), ruta: rutaNormal(d["ruta"] as string) };
      const base = esTexto(d["base"]) ? d["base"] : null;
      const host = esTexto(d["host"]) ? (d["host"] as string).replace(/^[a-z]+:\/\//i, "").replace(/^[^/]*@/, "").replace(/[/:?#].*$/, "").toLowerCase() : null;
      // Reemplaza a las que el parser haya dejado en esa línea, con o sin ruta: el extractor leyó mejor. Lo que el
      // parser supo de sus campos (cuerpo, query, respuesta) se conserva si el extractor no dice otra cosa.
      const clave = `${l.archivo}#${l.linea}`;
      const previos = x.llamadas.find((y) => delParser.llamadas.has(y) && y.archivo === l.archivo && y.linea === l.linea)?.campos ?? camposPrevios.get(clave);
      if (previos) camposPrevios.set(clave, previos);
      if (!corregidas.has(clave)) {
        corregidas.add(clave);
        x.llamadas = x.llamadas.filter((y) => !(delParser.llamadas.has(y) && y.archivo === l.archivo && y.linea === l.linea));
      }
      const propios: CamposLlamada = {};
      for (const k of ["envia", "query", "espera"] as const) {
        const f = d[k];
        if (f && typeof f === "object" && !Array.isArray(f) && Object.values(f).every(esTexto)) propios[k] = { tipo: esTexto(d[`${k}Tipo`]) ? (d[`${k}Tipo`] as string) : "declarado por extractor", forma: f as Forma };
      }
      const campos = { ...previos, ...propios };
      if (!x.llamadas.some((y) => y.archivo === l.archivo && y.linea === l.linea && y.metodo === l.metodo && y.url.ruta === l.ruta)) {
        x.llamadas.push({ paquete: paqueteDe(repo, l.archivo), ...l, extractor: true, url: host ? { base: "literal", host, ruta: l.ruta, texto: `https://${host}${l.ruta}` } : { base: base ? "dinamica" : "relativa", host: null, ruta: l.ruta, texto: base ? `\${${base}}${l.ruta}` : l.ruta }, dato: null, ...(Object.keys(campos).length ? { campos } : {}) });
      }
      inf.aceptados.llamadas++;
    }
    for (const d of lista(salida["pantallas"])) {
      const c = d["componente"] as Record<string, unknown> | null | undefined;
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!esTexto(d["ruta"]) || !d["ruta"].startsWith("/")
          ? "falta `ruta` (que empiece con /)"
          : c && !simbolo(c["archivo"], c["simbolo"])
            ? "no existe el símbolo del `componente` (declaralo en `simbolos`)"
            : diceDestino(d["archivo"] as string, d["linea"] as number, d["ruta"], c ? nombresCortos(c["simbolo"] as string) : [], [], "la pantalla"));
      if (m) {
        rechazar("pantallas", d, m);
        continue;
      }
      const paquete = paqueteDe(repo, d["archivo"] as string);
      const envuelta = lista(d["envuelta"]).filter((e) => simbolo(e["archivo"], e["simbolo"])).map((e) => ({ archivo: e["archivo"] as string, simbolo: e["simbolo"] as string }));
      const nueva = { paquete, ruta: d["ruta"] as string, archivo: d["archivo"] as string, linea: d["linea"] as number, componente: c ? { archivo: c["archivo"] as string, simbolo: c["simbolo"] as string } : null, envuelta };
      const ya = x.pantallas.find((y) => y.paquete === paquete && y.ruta === d["ruta"]);
      // Si el parser ya la tenía, el extractor le corrige el componente y las envolturas (un layout tomado por la página).
      if (ya && delParser.pantallas.has(ya)) x.pantallas[x.pantallas.indexOf(ya)] = nueva;
      else if (!ya) x.pantallas.push(nueva);
      inf.aceptados.pantallas++;
    }
    for (const d of lista(salida["navegaciones"])) {
      const tipo = d["tipo"] === "enlace" || d["tipo"] === "redirige" ? d["tipo"] : "navega";
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!esTexto(d["ruta"]) ? "falta `ruta`" : diceDestino(d["archivo"] as string, d["linea"] as number, d["ruta"], [], RUTA_ARMADA.test(d["ruta"]) || !literalesDeRuta(d["ruta"]).length ? METODOS_NAVEGACION : [], "la ruta"));
      if (m) {
        rechazar("navegaciones", d, m);
        continue;
      }
      // `desde` es el símbolo que navega. Si viene una ruta (`/pedidos`), es la pantalla desde la que se navega: se usa su
      // componente; si no hay pantalla con esa ruta, la navegación queda a nivel de archivo.
      let desde = esTexto(d["desde"]) ? (d["desde"] as string) : null;
      if (desde?.startsWith("/")) {
        const p = x.pantallas.find((y) => y.ruta === desde && y.componente?.archivo === d["archivo"]) ?? x.pantallas.find((y) => y.ruta === desde && y.componente);
        desde = p?.componente && p.componente.archivo === d["archivo"] ? p.componente.simbolo : null;
      }
      x.navegaciones.push({ paquete: paqueteDe(repo, d["archivo"] as string), archivo: d["archivo"] as string, linea: d["linea"] as number, desde, ruta: d["ruta"] as string, tipo });
      inf.aceptados.navegaciones++;
    }
    for (const d of lista(salida["accesos"])) {
      const verbo = VERBOS[String(d["verbo"] ?? d["op"] ?? "")];
      const modelosDe = (t: string) => x.modelos.filter((mo) => mo.tabla === t || mo.nombre === t).flatMap((mo) => [mo.nombre, ...(mo.tabla ? [mo.tabla] : [])]);
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!esTexto(d["tabla"])
          ? "falta `tabla`"
          : !verbo
            ? "`verbo` tiene que ser `lee` o `escribe`"
            : dice(d["archivo"] as string, d["linea"] as number, [d["tabla"], ...modelosDe(d["tabla"])].flatMap(formasDeTabla), "la tabla ni su modelo"));
      if (m || !verbo) {
        rechazar("accesos", d, m ?? "verbo inválido");
        continue;
      }
      const paquete = paqueteDe(repo, d["archivo"] as string), tabla = d["tabla"] as string;
      const columnas = Array.isArray(d["columnas"]) ? [...new Set(d["columnas"].filter(esTexto))].sort(cmp) : [];
      const ya = x.tablas.find((y) => y.archivo === d["archivo"] && y.linea === d["linea"] && y.verbo === verbo && (y.modelo === tabla || x.modelos.some((mo) => mo.nombre === y.modelo && mo.tabla === tabla)));
      // Si el parser ya vio ese acceso, el extractor le suma las columnas.
      if (ya) {
        if (columnas.length) ya.columnas = [...new Set([...(ya.columnas ?? []), ...columnas])].sort(cmp);
      } else if (d["soloColumnas"] === true) {
        // El extractor solo quería completar un acceso que ya estuviera en el índice: sin él, no crea nada.
        inf.omitidos = (inf.omitidos ?? 0) + 1;
        continue;
      } else {
        if (!x.modelos.some((mo) => mo.nombre === tabla)) x.modelos.push({ paquete, nombre: tabla, tabla, archivo: d["archivo"] as string, linea: d["linea"] as number });
        x.tablas.push({ paquete, archivo: d["archivo"] as string, linea: d["linea"] as number, modelo: tabla, verbo, ...(columnas.length ? { columnas } : {}), extractor: true });
      }
      inf.aceptados.accesos++;
    }
    for (const d of lista(salida["eventos"])) {
      const dir = d["direccion"] === "publica" || d["direccion"] === "consume" ? (d["direccion"] as "publica" | "consume") : null;
      const constante = esTexto(d["constante"]) ? d["constante"] : null;
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!esTexto(d["nombre"])
          ? "falta `nombre` (la clave del evento, el tópico o la cola)"
          : !dir
            ? "`direccion` tiene que ser `publica` o `consume`"
            : constante && !constanteNombra(constante, d["nombre"])
              ? `ninguna línea del repo declara la constante «${constante}» con el evento «${d["nombre"]}»`
              : dice(d["archivo"] as string, d["linea"] as number, [d["nombre"], ...(constante ? [constante] : [])], "el evento", finDe(d["archivo"] as string, d["linea"] as number)));
      if (m || !dir) {
        rechazar("eventos", d, m ?? "dirección inválida");
        continue;
      }
      const e = { paquete: paqueteDe(repo, d["archivo"] as string), archivo: d["archivo"] as string, linea: d["linea"] as number, nombre: d["nombre"] as string, direccion: dir, extractor: true as const };
      if (!(x.eventos ?? []).some((y) => y.archivo === e.archivo && y.linea === e.linea && y.nombre === e.nombre && y.direccion === e.direccion)) (x.eventos ??= []).push(e);
      inf.aceptados.eventos++;
    }
    for (const d of lista(salida["importa"])) {
      const destinos = Array.isArray(d["importa"]) ? (d["importa"] as unknown[]).filter(esTexto) : [];
      const m = !esTexto(d["archivo"]) || !enRepo.has(d["archivo"]) ? "el archivo no existe en el repo" : !destinos.length ? "falta `importa` (lista de archivos del repo)" : destinos.find((a) => !enRepo.has(a)) ? `no existe en el repo: ${destinos.find((a) => !enRepo.has(a))}` : null;
      if (m) {
        rechazar("importa", d, m);
        continue;
      }
      const a = archivoDe(d["archivo"] as string);
      a.importa = [...new Set([...(a.importa ?? []), ...destinos])].sort(cmp);
      inf.aceptados.importa++;
    }
    // Lo citado tiene que estar escrito en esa línea: el nombre del componente o del símbolo importado.
    const nombraEn = (archivo: string, linea: number, nombre: string) => (readFileSync(join(repo.raiz, archivo), "utf8").split("\n")[linea - 1] ?? "").includes(nombre);
    for (const d of lista(salida["componentes"])) {
      const m = cita(d["archivo"], d["linea"]) ?? (!esTexto(d["nombre"]) ? "falta `nombre`" : !nombraEn(d["archivo"] as string, d["linea"] as number, d["nombre"] as string) ? "el nombre no aparece en esa línea" : null);
      if (m) {
        rechazar("componentes", d, m);
        continue;
      }
      const a = archivoDe(d["archivo"] as string);
      if (!(a.componentes ??= []).some((c) => c.nombre === d["nombre"])) a.componentes.push({ nombre: d["nombre"] as string, linea: d["linea"] as number });
      a.componentes.sort((p, q) => p.linea - q.linea || cmp(p.nombre, q.nombre));
      inf.aceptados.componentes++;
    }
    for (const d of lista(salida["usos"])) {
      const desde = d["desde"] === undefined || d["desde"] === null ? null : d["desde"];
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!esTexto(d["paquete"]) || !esTexto(d["simbolo"])
          ? "faltan `paquete` o `simbolo`"
          : !nombraEn(d["archivo"] as string, d["linea"] as number, d["simbolo"] as string)
            ? "el símbolo no aparece en esa línea"
            : desde !== null && !simbolo(d["archivo"], desde)
              ? "no existe el símbolo `desde` (declaralo en `simbolos`)"
              : null);
      if (m) {
        rechazar("usos", d, m);
        continue;
      }
      const a = archivoDe(d["archivo"] as string);
      const u = { desde: desde as string | null, paquete: d["paquete"] as string, simbolo: d["simbolo"] as string, linea: d["linea"] as number };
      if (!(a.usaPaquetes ??= []).some((y) => y.desde === u.desde && y.paquete === u.paquete && y.simbolo === u.simbolo)) a.usaPaquetes.push(u);
      inf.aceptados.usos++;
    }
    for (const d of lista(salida["efectos"])) {
      const categoria = (CATEGORIAS_EFECTO as readonly string[]).includes(String(d["categoria"])) ? (d["categoria"] as CategoriaEfecto) : null;
      // Lo que se llama (`smtp.SendMail` o `SendMail`), la dependencia (`net/smtp` o `smtp`) o el host; sin ninguno, el servicio.
      const llamadaE = esTexto(d["llamada"]) ? d["llamada"].replace(/\(.*$/s, "") : null, dep = esTexto(d["dependencia"]) ? d["dependencia"] : null;
      const nombresE = [...(llamadaE ? [llamadaE, ...nombresCortos(llamadaE)] : []), ...(dep ? [dep, dep.split("/").pop()!] : []), ...(esTexto(d["host"]) ? [d["host"]] : [])];
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!categoria
          ? `\`categoria\` tiene que ser ${CATEGORIAS_EFECTO.join(", ")}`
          : !esTexto(d["servicio"])
            ? "falta `servicio` (el proveedor: SMTP, AWS S3, un host)"
            : dice(d["archivo"] as string, d["linea"] as number, nombresE.length ? nombresE : [d["servicio"]], "lo que se llama ni la dependencia", finDe(d["archivo"] as string, d["linea"] as number)));
      if (m || !categoria) {
        rechazar("efectos", d, m ?? "categoría inválida");
        continue;
      }
      const archivo = d["archivo"] as string, linea = d["linea"] as number;
      const host = esTexto(d["host"]) ? (d["host"] as string).replace(/^[a-z]+:\/\//i, "").replace(/^[^/]*@/, "").replace(/[/:?#].*$/, "").toLowerCase() : undefined;
      const env = Array.isArray(d["env"]) ? [...new Set((d["env"] as unknown[]).filter(esTexto))].sort(cmp) : [];
      // Reemplaza lo que el parser haya visto en esa línea: el extractor lo clasificó o lo corrigió.
      x.efectos = (x.efectos ?? []).filter((y) => !(delParser.efectos.has(y) && y.archivo === archivo && y.linea === linea));
      x.efectos.push({ paquete: paqueteDe(repo, archivo), archivo, linea, categoria, servicio: d["servicio"] as string, dependencia: esTexto(d["dependencia"]) ? (d["dependencia"] as string) : host ? "http" : (d["servicio"] as string), llamada: esTexto(d["llamada"]) ? (d["llamada"] as string).slice(0, 120) : (d["servicio"] as string), ...(host ? { host } : {}), ...(env.length ? { env } : {}), clasificado: true, extractor: true });
      inf.aceptados.efectos++;
    }
    for (const d of lista(salida["quitar"])) {
      const tipo = d["tipo"];
      const coincide = (y: { archivo: string; linea: number; ruta?: string | null }) =>
        (d["archivo"] === undefined || y.archivo === d["archivo"]) && (d["linea"] === undefined || y.linea === d["linea"]) && (d["ruta"] === undefined || y.ruta === d["ruta"]);
      const metodo = (v: string) => d["metodo"] === undefined || v === String(d["metodo"]).toUpperCase();
      const QUITABLES = ["llamada", "pantalla", "navegacion", "endpoint", "acceso", "evento", "invocacion", "efecto", "si_falla", "envuelve"];
      // Una envoltura que leyó el texto y no corre (comentada por configuración, un `.use` que no es middleware):
      // se quita por `nombre`, en todas las rutas o en las de `metodo`/`ruta`. Se aplica después de leerlas.
      if (tipo === "envuelve") {
        if (!esTexto(d["nombre"]) || (d["ruta"] !== undefined && (!esTexto(d["ruta"]) || !d["ruta"].startsWith("/")))) rechazar("quitar", d, "una envoltura se quita por `nombre` (con `metodo` y `ruta` opcionales)");
        else {
          (x.envolturasExtractor ??= { agregar: [], quitar: [] }).quitar.push({ nombre: d["nombre"] as string, ...(esTexto(d["metodo"]) ? { metodo: (d["metodo"] as string).toUpperCase() } : {}), ...(esTexto(d["ruta"]) ? { ruta: d["ruta"] as string } : {}) });
          inf.aceptados.quitar++;
        }
        continue;
      }
      const m = !QUITABLES.includes(String(tipo))
        ? `\`tipo\` tiene que ser ${QUITABLES.map((q) => `\`${q}\``).join(", ")}`
        : d["archivo"] === undefined && d["ruta"] === undefined && d["tabla"] === undefined && d["nombre"] === undefined
          ? "falta `archivo` (con `linea`), `ruta`, `tabla` o `nombre`: no se quita nada a ciegas"
          : d["archivo"] !== undefined
            ? existe(d["archivo"], d["linea"] ?? 1)
            : null;
      if (m) {
        rechazar("quitar", d, m);
        continue;
      }
      const invocaciones = () => x.archivos.reduce((n, a) => n + (a.invoca?.length ?? 0), 0);
      const total = () => x.llamadas.length + x.pantallas.length + x.navegaciones.length + x.endpoints.length + x.tablas.length + (x.eventos?.length ?? 0) + (x.efectos?.length ?? 0) + invocaciones();
      const antes = total();
      if (tipo === "llamada") x.llamadas = x.llamadas.filter((y) => !(delParser.llamadas.has(y) && coincide({ archivo: y.archivo, linea: y.linea, ruta: y.url.ruta }) && metodo(y.metodo)));
      if (tipo === "pantalla") x.pantallas = x.pantallas.filter((y) => !(delParser.pantallas.has(y) && coincide(y)));
      if (tipo === "navegacion") x.navegaciones = x.navegaciones.filter((y) => !(delParser.navegaciones.has(y) && coincide(y)));
      if (tipo === "endpoint") x.endpoints = x.endpoints.filter((y) => !(delParser.endpoints.has(y) && coincide(y) && metodo(y.metodo)));
      if (tipo === "acceso")
        x.tablas = x.tablas.filter((y) => {
          const fuera = delParser.tablas.has(y) && coincide(y) && (d["tabla"] === undefined || y.modelo === d["tabla"] || x.modelos.some((mo) => mo.nombre === y.modelo && mo.tabla === d["tabla"]));
          // Lo quitado no lo vuelven a sumar los accesos aprendidos.
          if (fuera) (x.accesosQuitados ??= []).push({ archivo: y.archivo, linea: y.linea });
          return !fuera;
        });
      // Una invocación que el parser resolvió mal (un despacho dinámico abierto a todas las implementaciones):
      // `archivo` es el del llamador, con `desde` (su símbolo), `hacia` (`Clase.metodo`) y `linea` opcionales.
      if (tipo === "invocacion") {
        const arc = x.archivos.find((f) => f.ruta === d["archivo"]);
        if (arc?.invoca)
          arc.invoca = arc.invoca.filter(
            (i) => !((d["linea"] === undefined || i.linea === d["linea"]) && (d["desde"] === undefined || i.desde === d["desde"]) && (d["hacia"] === undefined || i.simbolo === d["hacia"])),
          );
      }
      if (tipo === "efecto" && x.efectos) x.efectos = x.efectos.filter((y) => !(delParser.efectos.has(y) && coincide(y)));
      // Una llamada que el parser tomó por camino de error y es del flujo: vuelve a ser un paso (`siFalla: false`
      // también le gana a la lectura por texto de los lenguajes sin árbol).
      let desmarcadas = 0;
      if (tipo === "si_falla") {
        for (const i of x.archivos.find((f) => f.ruta === d["archivo"])?.invoca ?? []) {
          // En los lenguajes que se leen por texto la marca llega después: se deja dicho que no va.
          if ((d["linea"] === undefined || i.linea === d["linea"]) && (d["desde"] === undefined || i.desde === d["desde"]) && (d["hacia"] === undefined || i.simbolo === d["hacia"])) {
            desmarcadas++;
            i.siFalla = false;
          }
        }
        if (!desmarcadas) {
          rechazar("quitar", d, "no hay una invocación que coincida (`archivo` del llamador, con `desde`, `hacia` y `linea`)");
          continue;
        }
      }
      if (tipo === "evento" && x.eventos) x.eventos = x.eventos.filter((y) => !(delParser.eventos.has(y) && coincide(y) && (d["nombre"] === undefined || y.nombre === d["nombre"])));
      if (total() === antes && !desmarcadas) rechazar("quitar", d, "no coincide con nada que haya leído un parser");
      else inf.aceptados.quitar++;
    }
    for (const d of lista(salida["envuelve"])) {
      const rol = d["rol"] === undefined ? undefined : String(d["rol"]);
      const alcance = d["alcance"] === undefined ? undefined : String(d["alcance"]);
      const m =
        cita(d["archivo"], d["linea"]) ??
        (!esTexto(d["nombre"])
          ? "falta `nombre`"
          : rol !== undefined && !(ROLES_ENVOLTURA as readonly string[]).includes(rol)
            ? `\`rol\` tiene que ser ${ROLES_ENVOLTURA.join(", ")}`
            : alcance !== undefined && !(ALCANCES_ENVOLTURA as readonly string[]).includes(alcance)
              ? `\`alcance\` tiene que ser ${ALCANCES_ENVOLTURA.join(", ")}`
              : d["ruta"] !== undefined && (!esTexto(d["ruta"]) || !d["ruta"].startsWith("/"))
                ? "`ruta` tiene que empezar con / (con * al final para un prefijo)"
                : d["simbolo"] !== undefined && !simbolo(d["archivo"], d["simbolo"])
                  ? "no existe el `simbolo` en ese archivo (declaralo en `simbolos`)"
                  : dice(d["archivo"] as string, d["linea"] as number, [...nombresCortos(d["nombre"]), ...(esTexto(d["simbolo"]) ? nombresCortos(d["simbolo"]) : [])], "la envoltura"));
      if (m) {
        rechazar("envuelve", d, m);
        continue;
      }
      (x.envolturasExtractor ??= { agregar: [], quitar: [] }).agregar.push({
        nombre: d["nombre"] as string,
        archivo: d["archivo"] as string,
        linea: d["linea"] as number,
        ...(rol ? { rol: rol as RolEnvoltura } : {}),
        ...(alcance ? { alcance: alcance as AlcanceEnvoltura } : {}),
        ...(esTexto(d["simbolo"]) ? { simbolo: `${d["archivo"] as string}#${d["simbolo"]}` } : {}),
        ...(esTexto(d["metodo"]) ? { metodo: (d["metodo"] as string).toUpperCase() } : {}),
        ...(esTexto(d["ruta"]) ? { ruta: d["ruta"] as string } : {}),
      });
      inf.aceptados.envuelve++;
    }
    for (const d of lista(salida["esquema"])) {
      const cols = Array.isArray(d["columnas"]) ? (d["columnas"] as unknown[]).filter((c): c is Record<string, unknown> => !!c && typeof c === "object" && esTexto((c as Record<string, unknown>)["nombre"])) : [];
      const m = cita(d["archivo"], d["linea"]) ?? (!esTexto(d["tabla"]) ? "falta `tabla`" : !cols.length ? "faltan `columnas` con `nombre`" : null);
      if (m) {
        rechazar("esquema", d, m);
        continue;
      }
      // La tabla o alguna de sus columnas tiene que aparecer en el archivo citado.
      const texto = readFileSync(join(repo.raiz, d["archivo"] as string), "utf8").toLowerCase();
      if (![d["tabla"] as string, ...cols.map((c) => c["nombre"] as string)].some((n) => texto.includes(n.toLowerCase()))) {
        rechazar("esquema", d, "ni la tabla ni sus columnas aparecen en ese archivo");
        continue;
      }
      const tabla = d["tabla"] as string;
      x.esquema = [
        {
          paquete: paqueteDe(repo, d["archivo"] as string),
          tabla,
          archivo: d["archivo"] as string,
          linea: d["linea"] as number,
          columnas: cols.map((c) => ({ nombre: c["nombre"] as string, tipo: esTexto(c["tipo"]) ? c["tipo"] : "?", nulo: c["nulo"] === true, pk: c["pk"] === true })),
          fks: [],
        },
        ...(x.esquema ?? []).filter((t) => t.tabla !== tabla),
      ];
      inf.aceptados.esquema++;
    }
    for (const k of Object.keys(salida)) if (!(TIPOS as readonly string[]).includes(k)) rechazar("simbolos", k, `sección desconocida: ${k}`);

    const total = TIPOS.reduce((n, t) => n + inf.aceptados[t], 0);
    const previo = previos.find((p) => p.extractor === nombre);
    if (previo && !previo.error) {
      inf.antes = TIPOS.reduce((n, t) => n + (previo.aceptados?.[t] ?? 0), 0);
      // Devolvió bastante menos que la vez anterior: el código cambió y el extractor quedó viejo.
      if (inf.antes >= 10 && total < inf.antes * 0.7) inf.caida = true;
    }
  }
  if (aprobadosCambiaron) await escribirAprobados(raizBrain, aprobados);
  x.archivos.sort((a, b) => cmp(a.ruta, b.ruta));
  for (const a of x.archivos) if (a.sinResolver && !a.sinResolver.length) delete a.sinResolver;
  return informes;
}
