import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { ALCANCES_ENVOLTURA, cmp, ROLES_ENVOLTURA } from "@flowbrain/core";
import { CATEGORIAS_EFECTO, paqueteDe, type AlcanceEnvoltura, type CategoriaEfecto, type CamposLlamada, type Despacho, type Extraccion, type Forma, type Liga, type RepoFuente, type RolEnvoltura } from "./tipos.js";

/**
 * Extractores del proyecto: programas chicos, escritos para un repo en particular (por una persona o por un modelo que
 * estudió cómo está hecho), que completan lo que los parsers de FlowBrain no entienden. Viven en
 * `<brain>/extractors/<repo-id>/` y corren en cada indexación, después de los parsers.
 *
 * Contrato: el programa recibe la ruta del repo como primer argumento (y en `FLOWBRAIN_REPO`), corre parado en ella e
 * imprime un JSON por la salida estándar. Cómo lo arma es asunto suyo: el lenguaje del repo no importa. FlowBrain no le
 * cree: cada dato tiene que citar un archivo del repo y una línea que exista; lo que no se comprueba se descarta y queda
 * en el informe.
 *
 * ```json
 * {
 *   "simbolos":     [{ "archivo": "src/Pedidos.go", "nombre": "PedidosHandler.Crear", "tipo": "metodo", "linea": 20, "fin": 41 }],
 *   "invocaciones": [{ "desde": { "archivo": "…", "simbolo": "…" }, "hacia": { "archivo": "…", "simbolo": "…" }, "linea": 27 },
 *                    { "desde": { "archivo": "src/bus.go", "simbolo": "Ejecutar" }, "hacia": { "archivo": "src/crear.go", "simbolo": "Crear.Handle" }, "linea": 9, "despacho": { "por": "0" } },
 *                    { "desde": { "archivo": "src/svc.go", "simbolo": "Svc.Crear" }, "hacia": { "archivo": "src/bus.go", "simbolo": "Ejecutar" }, "linea": 14, "liga": [{ "por": "0", "a": ["src/crear.go#Crear"] }] }],
 *   "referencias":  [{ "desde": { "archivo": "src/Pedidos.go", "simbolo": "PedidosHandler.Crear" }, "hacia": { "archivo": "src/tipos.go", "simbolo": "EstadoPedido" }, "linea": 30 }],
 *   "endpoints":    [{ "metodo": "POST", "ruta": "/pedidos", "archivo": "src/rutas.go", "linea": 12, "handler": { "archivo": "src/Pedidos.go", "simbolo": "PedidosHandler.Crear" } }],
 *   "llamadas":     [{ "archivo": "src/api.ts", "linea": 30, "metodo": "GET", "ruta": "/pedidos/{id}", "base": "API_URL" }, { "archivo": "…", "linea": 9, "metodo": "POST", "ruta": "/v1/charges", "host": "api.stripe.com", "envia": { "monto": "number", "nota?": "string" }, "espera": { "id": "string" } }],
 *   "pantallas":    [{ "ruta": "/pedidos", "archivo": "src/rutas.tsx", "linea": 8, "componente": { "archivo": "…", "simbolo": "Pedidos" } }],
 *   "navegaciones": [{ "archivo": "…", "linea": 14, "desde": "PedidosPage.irAlDetalle", "ruta": "/pedidos/{id}", "tipo": "navega" }],
 *   "eventos":      [{ "archivo": "…", "linea": 50, "nombre": "pago.confirmado", "direccion": "publica" }],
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
export const RUTA_INFORME_EXTRACTORES = (repo: string) => `_build/extractors/${repo}.json`;

const INTERPRETES: Record<string, string> = { ".mjs": "node", ".js": "node", ".cjs": "node", ".py": "python3", ".sh": "sh", ".rb": "ruby", ".php": "php" };
const TIEMPO_MS = 180_000;
const TIPOS = ["simbolos", "invocaciones", "referencias", "endpoints", "llamadas", "pantallas", "navegaciones", "accesos", "esquema", "eventos", "importa", "componentes", "usos", "efectos", "envuelve", "quitar"] as const;
type Tipo = (typeof TIPOS)[number];

export interface InformeExtractor {
  extractor: string;
  ms: number;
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
}

/**
 * macOS: el extractor corre sin red, sin poder escribir en el disco y sin leer archivos de entorno reales. En otros
 * sistemas corre con el entorno recortado (sin variables del usuario) y el mismo tope de tiempo.
 */
const PERFIL_SANDBOX = [
  "(version 1)",
  "(allow default)",
  "(deny network*)",
  '(deny file-write* (subpath "/"))',
  '(allow file-write* (subpath "/dev"))',
  '(deny file-read* (regex #"/\\.env$") (regex #"/\\.env\\.(local|prod|production|development|dev|staging|test)$") (regex #"/env\\.(prod|production|local)$"))',
].join("");
const ejecutar = promisify(execFile);

async function correr(archivo: string, repo: RepoFuente): Promise<string> {
  const ext = archivo.slice(archivo.lastIndexOf("."));
  const base = [INTERPRETES[ext]!, archivo, repo.raiz];
  const sandbox = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");
  const [cmd, ...args] = sandbox ? ["/usr/bin/sandbox-exec", "-p", PERFIL_SANDBOX, ...base] : base;
  const env = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", LANG: "C.UTF-8", FLOWBRAIN_REPO: repo.raiz };
  const { stdout } = await ejecutar(cmd!, args, { cwd: repo.raiz, env, timeout: TIEMPO_MS, maxBuffer: 256 * 1024 * 1024 });
  return stdout;
}

const esTexto = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const esLinea = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const lista = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const VERBOS: Record<string, "lee_de" | "escribe_en"> = { lee: "lee_de", lee_de: "lee_de", read: "lee_de", escribe: "escribe_en", escribe_en: "escribe_en", write: "escribe_en" };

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
export async function correrExtractores(raizBrain: string, repoId: string, repo: RepoFuente, x: Extraccion): Promise<InformeExtractor[]> {
  const dir = join(raizBrain, CARPETA_EXTRACTORES, repoId);
  const programas = (await readdir(dir).catch(() => [] as string[])).filter((n) => INTERPRETES[n.slice(n.lastIndexOf("."))] && !n.startsWith(".") && !n.startsWith("_")).sort(cmp);
  if (!programas.length) return [];
  const previos = await readFile(join(raizBrain, RUTA_INFORME_EXTRACTORES(repoId)), "utf8").then((t) => (JSON.parse(t) as { extractores?: InformeExtractor[] }).extractores ?? [], () => [] as InformeExtractor[]);
  const enRepo = new Set(repo.archivos);
  const lineas = new Map<string, number>();
  const lineasDe = (a: string) => lineas.get(a) ?? lineas.set(a, readFileSync(join(repo.raiz, a), "utf8").split("\n").length).get(a)!;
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
    const t0 = Date.now();
    let salida: Record<string, unknown>;
    try {
      salida = JSON.parse(await correr(join(dir, nombre), repo)) as Record<string, unknown>;
    } catch (e) {
      inf.ms = Date.now() - t0;
      inf.error = (e as Error).message.split("\n").slice(0, 3).join(" ").slice(0, 300);
      continue;
    }
    inf.ms = Date.now() - t0;
    const rechazar = (tipo: Tipo, d: unknown, motivo: string) => {
      inf.rechazados++;
      if (inf.motivos.length < 15) inf.motivos.push(`${tipo}: ${motivo} — ${JSON.stringify(d).slice(0, 140)}`);
    };
    /** El dato cita un archivo del repo y una línea que existe. */
    const cita = (archivo: unknown, linea: unknown): string | null =>
      !esTexto(archivo) || !enRepo.has(archivo) ? "el archivo no existe en el repo" : !esLinea(linea) || linea > lineasDe(archivo) ? "la línea no existe en ese archivo" : null;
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
      const m = cita(d["archivo"], d["linea"]) ?? (!esTexto(d["nombre"]) ? "falta el nombre" : d["fin"] !== undefined && (!esLinea(d["fin"]) || d["fin"] < (d["linea"] as number) || d["fin"] > lineasDe(d["archivo"] as string)) ? "`fin` no es una línea válida" : null);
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
      const m = !s ? "no existe el símbolo `desde` (declaralo en `simbolos`)" : !simbolo(a?.["archivo"], a?.["simbolo"]) ? "no existe el símbolo `hacia` (declaralo en `simbolos`)" : !esLinea(d["linea"]) || d["linea"] < s.linea || d["linea"] > (s.fin ?? s.linea) ? "la línea no está dentro del símbolo que llama" : null;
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
      } else (arc.invoca ??= []).push({ desde: de!["simbolo"] as string, archivo: a!["archivo"] as string, simbolo: a!["simbolo"] as string, linea: d["linea"] as number, ...(desp ? { despacho: desp } : {}), ...(liga ? { liga } : {}), ...(sf !== undefined ? { siFalla: sf } : {}) });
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
      const m = !s ? "no existe el símbolo `desde` (declaralo en `simbolos`)" : !simbolo(a?.["archivo"], a?.["simbolo"]) ? "no existe el símbolo `hacia` (declaralo en `simbolos`)" : !esLinea(d["linea"]) || d["linea"] < s.linea || d["linea"] > (s.fin ?? s.linea) ? "la línea no está dentro del símbolo que lo nombra" : null;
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
        (!esTexto(d["metodo"]) || !esTexto(d["ruta"]) || !d["ruta"].startsWith("/") ? "faltan `metodo` o `ruta` (que empiece con /)" : h && !sh ? "no existe el símbolo del `handler` (declaralo en `simbolos`)" : null);
      if (m) {
        rechazar("endpoints", d, m);
        continue;
      }
      // Con `handler`, la evidencia del endpoint pasa al método que lo atiende (como hacen los parsers): de ahí arrancan
      // el recorrido y la traza. El paquete sigue siendo el de la declaración de la ruta.
      const donde = sh ? { archivo: h!["archivo"] as string, linea: sh.linea, declarado: { archivo: d["archivo"] as string, linea: d["linea"] as number } } : { archivo: d["archivo"] as string, linea: d["linea"] as number };
      const e = { paquete: paqueteDe(repo, d["archivo"] as string), metodo: (d["metodo"] as string).toUpperCase(), ruta: d["ruta"] as string, request: esTexto(d["request"]) ? d["request"] : null, response: esTexto(d["response"]) ? d["response"] : null, ...donde };
      const ya = x.endpoints.find((y) => y.paquete === e.paquete && y.metodo === e.metodo && y.ruta === e.ruta);
      // Si el parser ya lo tenía, el extractor le corrige dónde se atiende.
      if (ya && sh && delParser.endpoints.has(ya)) x.endpoints[x.endpoints.indexOf(ya)] = { ...ya, ...donde };
      else if (!ya) x.endpoints.push(e);
      inf.aceptados.endpoints++;
    }
    for (const d of lista(salida["llamadas"])) {
      const m = cita(d["archivo"], d["linea"]) ?? (!esTexto(d["metodo"]) || !esTexto(d["ruta"]) || !d["ruta"].startsWith("/") ? "faltan `metodo` o `ruta` (que empiece con /)" : null);
      if (m) {
        rechazar("llamadas", d, m);
        continue;
      }
      const l = { archivo: d["archivo"] as string, linea: d["linea"] as number, metodo: (d["metodo"] as string).toUpperCase(), ruta: d["ruta"] as string };
      const base = esTexto(d["base"]) ? d["base"] : null;
      const host = esTexto(d["host"]) ? (d["host"] as string).replace(/^[a-z]+:\/\//i, "").replace(/[/:].*$/, "").toLowerCase() : null;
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
        x.llamadas.push({ paquete: paqueteDe(repo, l.archivo), ...l, url: host ? { base: "literal", host, ruta: l.ruta, texto: `https://${host}${l.ruta}` } : { base: base ? "dinamica" : "relativa", host: null, ruta: l.ruta, texto: base ? `\${${base}}${l.ruta}` : l.ruta }, dato: null, ...(Object.keys(campos).length ? { campos } : {}) });
      }
      inf.aceptados.llamadas++;
    }
    for (const d of lista(salida["pantallas"])) {
      const c = d["componente"] as Record<string, unknown> | null | undefined;
      const m = cita(d["archivo"], d["linea"]) ?? (!esTexto(d["ruta"]) || !d["ruta"].startsWith("/") ? "falta `ruta` (que empiece con /)" : c && !simbolo(c["archivo"], c["simbolo"]) ? "no existe el símbolo del `componente` (declaralo en `simbolos`)" : null);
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
      const m = cita(d["archivo"], d["linea"]) ?? (!esTexto(d["ruta"]) ? "falta `ruta`" : null);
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
      const m = cita(d["archivo"], d["linea"]) ?? (!esTexto(d["tabla"]) ? "falta `tabla`" : !verbo ? "`verbo` tiene que ser `lee` o `escribe`" : null);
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
        x.tablas.push({ paquete, archivo: d["archivo"] as string, linea: d["linea"] as number, modelo: tabla, verbo, ...(columnas.length ? { columnas } : {}) });
      }
      inf.aceptados.accesos++;
    }
    for (const d of lista(salida["eventos"])) {
      const dir = d["direccion"] === "publica" || d["direccion"] === "consume" ? (d["direccion"] as "publica" | "consume") : null;
      const m = cita(d["archivo"], d["linea"]) ?? (!esTexto(d["nombre"]) ? "falta `nombre` (la clave del evento, el tópico o la cola)" : !dir ? "`direccion` tiene que ser `publica` o `consume`" : null);
      if (m || !dir) {
        rechazar("eventos", d, m ?? "dirección inválida");
        continue;
      }
      const e = { paquete: paqueteDe(repo, d["archivo"] as string), archivo: d["archivo"] as string, linea: d["linea"] as number, nombre: d["nombre"] as string, direccion: dir };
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
      const m = cita(d["archivo"], d["linea"]) ?? (!categoria ? `\`categoria\` tiene que ser ${CATEGORIAS_EFECTO.join(", ")}` : !esTexto(d["servicio"]) ? "falta `servicio` (el proveedor: SMTP, AWS S3, un host)" : null);
      if (m || !categoria) {
        rechazar("efectos", d, m ?? "categoría inválida");
        continue;
      }
      const archivo = d["archivo"] as string, linea = d["linea"] as number;
      const host = esTexto(d["host"]) ? (d["host"] as string).replace(/^[a-z]+:\/\//i, "").replace(/[/:].*$/, "").toLowerCase() : undefined;
      const env = Array.isArray(d["env"]) ? [...new Set((d["env"] as unknown[]).filter(esTexto))].sort(cmp) : [];
      // Reemplaza lo que el parser haya visto en esa línea: el extractor lo clasificó o lo corrigió.
      x.efectos = (x.efectos ?? []).filter((y) => !(delParser.efectos.has(y) && y.archivo === archivo && y.linea === linea));
      x.efectos.push({ paquete: paqueteDe(repo, archivo), archivo, linea, categoria, servicio: d["servicio"] as string, dependencia: esTexto(d["dependencia"]) ? (d["dependencia"] as string) : host ? "http" : (d["servicio"] as string), llamada: esTexto(d["llamada"]) ? (d["llamada"] as string).slice(0, 120) : (d["servicio"] as string), ...(host ? { host } : {}), ...(env.length ? { env } : {}), clasificado: true });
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
            ? cita(d["archivo"], d["linea"] ?? 1)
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
                  : null);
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
  x.archivos.sort((a, b) => cmp(a.ruta, b.ruta));
  for (const a of x.archivos) if (a.sinResolver && !a.sinResolver.length) delete a.sinResolver;
  return informes;
}
