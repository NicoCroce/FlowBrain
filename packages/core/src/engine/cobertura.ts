import { avisosDelPerfil, resumenDelPerfil } from "./perfil.js";
import { parse } from "yaml";
import { cmp } from "../canonical.js";
import { despachosSinResolver, LEE_CAMINO_DE_ERROR, LEE_ENVOLTURA, METODOS_CON_ENVOLTURA, rolesDeManejoDeErrores } from "../funcionalidades.js";
import { llamadasDePantalla, llamadasPorResolver, type PorResolverParams } from "./codigo.js";
import type { Contexto } from "./contexto.js";
import { ConsultaError, normalizar, rutaCoincide } from "./herramientas.js";
import { CONFIANZA_POR_ORIGEN, confianzaDeOrigenes, fidelidadDeArchivos, QUE_ES_ORIGEN } from "./fidelidad.js";

/**
 * Cobertura del índice de un brain: qué parte de lo que hay en el código quedó conectada. Es el número que tiene que
 * subir quien completa el índice (una persona, o un modelo que escribe extractores), y el que avisa cuando algo se
 * rompe. Los controles (`checks.yaml`, en la raíz del brain) son hechos verificados a mano que tienen que seguir saliendo.
 *
 * ```yaml
 * controles:
 *   - { tipo: endpoint, metodo: POST, ruta: "/api/login" }
 *   - { tipo: pantalla, ruta: "/login" }
 *   - { tipo: llamada, archivo: "src/features/auth/api.ts", metodo: POST, ruta: "/login" }
 *   - { tipo: traza, endpoint: "POST /api/login", tabla: "user", nota: "el login actualiza el token del usuario" }
 *   - { tipo: alcanza, pantalla: "/login", metodo: POST, ruta: "/login", nota: "la traza de un front: pantalla → llamada" }
 * ```
 */
export const ARCHIVO_CONTROLES = "checks.yaml";

export interface Control {
  tipo: "endpoint" | "pantalla" | "llamada" | "traza" | "alcanza";
  pantalla?: string;
  metodo?: string;
  ruta?: string;
  archivo?: string;
  endpoint?: string;
  tabla?: string;
  nota?: string;
}

export function leerControles(texto: string): { controles: Control[]; malFormados: string[] } {
  const controles: Control[] = [], malFormados: string[] = [];
  let doc: unknown;
  try {
    doc = parse(texto);
  } catch (e) {
    return { controles, malFormados: [`${ARCHIVO_CONTROLES}: invalid YAML (${(e as Error).message.split("\n")[0]})`] };
  }
  const t = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const lista = (doc as { controles?: unknown } | null)?.controles;
  (Array.isArray(lista) ? lista : []).forEach((x: Record<string, unknown>, i) => {
    const c = { tipo: t(x?.["tipo"]), pantalla: t(x?.["pantalla"]), metodo: t(x?.["metodo"])?.toUpperCase(), ruta: t(x?.["ruta"]), archivo: t(x?.["archivo"]), endpoint: t(x?.["endpoint"]), tabla: t(x?.["tabla"]), nota: t(x?.["nota"]) };
    const ok =
      (c.tipo === "endpoint" && c.metodo && c.ruta) || (c.tipo === "pantalla" && c.ruta) || (c.tipo === "llamada" && c.archivo && c.metodo && c.ruta) || (c.tipo === "traza" && c.endpoint && /^[A-Za-z]+ \//.test(c.endpoint) && c.tabla) || (c.tipo === "alcanza" && c.pantalla && c.metodo && c.ruta?.startsWith("/"));
    if (ok) controles.push(Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) as unknown as Control);
    else malFormados.push(`control ${i + 1}: unknown type or missing fields (${JSON.stringify(x).slice(0, 120)})`);
  });
  return { controles, malFormados };
}

export interface InformeExtractorBreve {
  repo: string;
  extractor: string;
  error?: string;
  aceptados: Record<string, number>;
  rechazados: number;
  motivos: string[];
  antes?: number;
  caida?: true;
  /** No se ejecutó: nuevo o cambiado sin aprobar, o sin sandbox y sin aceptarlo. `aviso` dice cómo destrabarlo. */
  bloqueado?: "sin_aprobar" | "sin_sandbox";
  aviso?: string;
  /** No corrió, pero se usó la última salida de una versión aprobada. */
  previa?: true;
}

/** Lo que el listado de un repo no leyó (`_build/listing/<repo>.json`): sin git, archivos grandes o minificados, carpetas salteadas. */
export interface ListadoBreve {
  repo: string;
  fuente: "git" | "disco";
  omitidos: { carpetas: Array<{ carpeta: string; archivos?: number }>; nombres: string[]; symlinks: string[]; grandes: string[]; minificados: string[] };
  avisos: string[];
}

export interface CoberturaParams extends PorResolverParams {
  controles?: Control[];
  extractores?: InformeExtractorBreve[];
  listados?: ListadoBreve[];
}

const pct = (n: number, de: number) => (de ? Math.round((1000 * n) / de) / 10 : null);

export function cobertura(ctx: Contexto, p: CoberturaParams = {}) {
  const ix = ctx.codigo;
  if (!ix) throw new ConsultaError("parametro_invalido", "there is no code index: run `flowbrain index <repo>` and `flowbrain compile`");
  const r = llamadasPorResolver(ctx, { limite: 0, ...(p.declaradas ? { declaradas: p.declaradas } : {}) });
  const lado = (r as { delLadoQueLlama?: { pantallas?: number; pantallasSinLlamadas?: number; funcionalidadesSinLlamadas?: unknown[]; httpSinRuta: { total: number } } }).delLadoQueLlama;
  const pendientes = ix.llamadasPendientes.filter((l) => l.llamada);
  let unidas = 0;
  for (const xs of ix.llamanEndpoint.values()) unidas += xs.length;
  const http = unidas + pendientes.length, sinRuta = lado?.httpSinRuta.total ?? 0;
  const conMetodo = r.endpoints - r.sinMetodo.total;

  // ---------- Controles: hechos verificados a mano que tienen que seguir saliendo ----------
  const endpoints = ctx.graph.nodes.filter((n) => n.tipo === "endpoint");
  const epDe = (metodo: string, ruta: string) => endpoints.find((n) => String(n.atributos["metodo"]).toUpperCase() === metodo && rutaCoincide(String(n.atributos["ruta"]), ruta) && String(n.atributos["ruta"]).split("/").length === ruta.split("/").length);
  // La ruta de un control puede ser la del front (`/login`) o la completa (`/api/login`): alcanza con que una termine en
  // la otra, segmento a segmento.
  const igual = (a: string, b: string) => {
    const x = a.split("/").filter(Boolean), y = b.split("/").filter(Boolean), k = Math.min(x.length, y.length);
    return k > 0 && (rutaCoincide(x.slice(-k).join("/"), y.slice(-k).join("/")) || rutaCoincide(y.slice(-k).join("/"), x.slice(-k).join("/")));
  };
  const cumple = (c: Control): boolean => {
    if (c.tipo === "endpoint") return !!epDe(c.metodo!, c.ruta!);
    if (c.tipo === "pantalla") return ctx.graph.nodes.some((n) => n.tipo === "pantalla" && n.atributos["ruta"] === c.ruta);
    if (c.tipo === "llamada") {
      const enArchivo = (ev: string) => ev.replace(/#L\d+$/, "").endsWith(c.archivo!);
      if (pendientes.some((l) => enArchivo(l.evidencia) && l.llamada!.metodo === c.metodo && !!l.llamada!.ruta && igual(l.llamada!.ruta, c.ruta!))) return true;
      for (const [ep, xs] of ix.llamanEndpoint) {
        const n = ctx.nodo.get(ep);
        if (n && String(n.atributos["metodo"]).toUpperCase() === c.metodo && igual(String(n.atributos["ruta"]), c.ruta!) && xs.some((x) => enArchivo(x.evidencia))) return true;
      }
      return false;
    }
    if (c.tipo === "alcanza") {
      return ctx.graph.nodes.filter((n) => n.tipo === "pantalla" && n.atributos["ruta"] === c.pantalla).some((n) => llamadasDePantalla(ctx, n.id).some((l) => l.metodo === c.metodo && igual(l.ruta, c.ruta!)));
    }
    const [metodo, ...resto] = c.endpoint!.split(" ");
    const ep = epDe(metodo!.toUpperCase(), resto.join(" "));
    const tabla = normalizar(c.tabla!);
    return !!ep && ix.recorredor.desdeEndpoint(ep.id).pasos.some((x) => x.toca.some((t) => (t.verbo === "lee_de" || t.verbo === "escribe_en") && [t.hasta, t.hasta.replace(/^tabla-/, ""), ctx.nodo.get(t.hasta)?.nombre ?? ""].some((k) => normalizar(k) === tabla)));
  };
  const fallan = (p.controles ?? []).filter((c) => !cumple(c));
  const tablas = ctx.graph.nodes.filter((n) => n.tipo === "tabla");
  const sinColumnas = tablas.filter((n) => !(n.atributos["columnas"] as unknown[] | undefined)?.length).sort((a, b) => (a.nombre < b.nombre ? -1 : 1));
  const extractores = p.extractores ?? [];
  // Despachos dinámicos (ejecutores genéricos, handlers, estrategias, buses): cuántos hay y cuántos quedaron sin
  // resolver. Sin resolver, el recorrido se corta ahí con un aviso en vez de abrir todas las implementaciones.
  let despachosTotal = 0;
  for (const e of ix.estructura.values()) despachosTotal += new Set(e.invoca.filter((i) => i.despacho).map((i) => `${i.desde}\u0000${i.linea}\u0000${i.despacho!.por}`)).size;
  const despSin = despachosSinResolver(ix.estructura);
  const avisos = [
    ...(despSin.length ? [`${despSin.length} dynamic dispatches unresolved (a call through an interface or callable with several implementations whose target depends on the caller): teach them with an extractor (despacho/liga) or calls.yaml; see fidelity`] : []),
    ...extractores.filter((e) => e.bloqueado).map((e) => `${e.aviso ?? `extractor ${e.repo}/${e.extractor} did not run (${e.bloqueado})`}${e.previa ? "; meanwhile its last approved output is used" : "; nothing it declares is in the index"}`),
    ...extractores.filter((e) => e.error).map((e) => `extractor ${e.repo}/${e.extractor} did not run: ${e.error}`),
    ...extractores.filter((e) => e.caida).map((e) => `extractor ${e.repo}/${e.extractor} returned much less than last time (${e.antes} before): the code changed and it may be outdated`),
    ...extractores.filter((e) => e.rechazados).map((e) => `extractor ${e.repo}/${e.extractor} had ${e.rechazados} rejected items: ${e.motivos[0] ?? ""}`),
    ...(fallan.length ? [`${fallan.length} of ${(p.controles ?? []).length} checks no longer pass: something that was verified stopped showing up`] : []),
    ...avisosDelPerfil(ctx.perfiles ?? []),
  ];
  // Efectos externos (SDKs, librerías, APIs de terceros): los que el índice no pudo clasificar son trabajo del análisis.
  const efectos = { total: 0, sinClasificar: [] as string[] };
  for (const [archivo, d] of ix.porArchivo) {
    efectos.total += d.efectos ?? 0;
    for (const s of d.sinClasificar ?? []) efectos.sinClasificar.push(`${archivo}#L${s.linea} ${s.dependencia}`);
  }
  // Camino de error (`si_falla`): cuántas llamadas son solo de error, cuántas piezas son de manejo de errores y en qué
  // archivos no se puede leer (un lenguaje sin lector: lo dice un extractor).
  const roles = rolesDeManejoDeErrores(ix.estructura);
  const error = { llamadas: 0, siFalla: 0, sinLector: [] as string[] };
  for (const [archivo, e] of ix.estructura) {
    error.llamadas += e.invoca.length;
    error.siFalla += e.invoca.filter((i) => i.siFalla).length;
    if (e.invoca.length && !LEE_CAMINO_DE_ERROR.test(archivo) && !e.invoca.some((i) => i.siFalla)) error.sinLector.push(archivo);
  }
  // Envoltura (`envuelve`): cuántos endpoints HTTP tienen middleware/guardas a la vista, cuántos endpoints envuelve
  // cada pieza y en qué archivos no se puede leer (un lenguaje sin lector: lo declara un extractor).
  const env = { endpoints: 0, conEnvoltura: 0, sinLector: [] as string[] };
  const piezas = new Map<string, { nombre: string; rol: string; ev: string; endpoints: number }>();
  for (const n of ctx.graph.nodes) {
    if (n.tipo !== "endpoint" || !METODOS_CON_ENVOLTURA.has(String(n.atributos["metodo"] ?? "").toUpperCase())) continue;
    env.endpoints++;
    const ws = ix.envolturas.get(n.id);
    if (ws) env.conEnvoltura++;
    for (const w of ws ?? []) {
      const k = `${w.nombre}\u0000${w.evidencia}`;
      const x = piezas.get(k) ?? piezas.set(k, { nombre: w.nombre, rol: w.rol, ev: w.evidencia, endpoints: 0 }).get(k)!;
      x.endpoints++;
    }
    const archivo = String(n.atributos["evidencia"] ?? "").replace(/#L\d+$/, "");
    if (!ws && archivo && !LEE_ENVOLTURA.test(archivo) && !env.sinLector.includes(archivo)) env.sinLector.push(archivo);
  }
  if (env.sinLector.length) avisos.push(`${env.sinLector.length} files serve HTTP endpoints in a language whose middleware, guards and interceptors FlowBrain cannot read: declare what wraps them with an extractor (envuelve); see \`flowbrain fidelity --signal envoltura\``);
  if (error.sinLector.length) avisos.push(`${error.sinLector.length} files in a language whose error path (catch/except/rescue) FlowBrain cannot read: what they call only on failure shows as flow steps; mark it with an extractor (si_falla); see \`flowbrain fidelity --signal errores\``);
  if (efectos.sinClasificar.length) avisos.push(`${efectos.sinClasificar.length} calls to third-party dependencies the index could not classify as an external effect: classify them with an extractor (efectos) or remove them (quitar); see \`flowbrain fidelity --signal efectos\``);
  // Lo que el listado de cada repo no leyó: sin git (entra lo que .gitignore ignoraría), archivos grandes o minificados,
  // carpetas de nombre genérico salteadas. Nunca un tope silencioso.
  const listados = p.listados ?? [];
  for (const l of listados) for (const a of l.avisos) avisos.push(`${l.repo}: ${a}`);
  // Lo que el parser no pudo leer de cada archivo (dec. 278): sintaxis rota, imports del repo sin resolver, rutas o
  // prefijos que no se pueden evaluar. Cada archivo con su línea, sin recortar.
  const lectura: Record<"sintaxis" | "import" | "ruta" | "prefijo", string[]> = { sintaxis: [], import: [], ruta: [], prefijo: [] };
  for (const [archivo, e] of [...ix.estructura.entries()].sort((a, b) => cmp(a[0], b[0]))) for (const h of e.lectura ?? []) lectura[h.tipo].push(`${archivo}#L${h.linea}: ${h.detalle}`);
  const QUE_LECTURA = { sintaxis: "syntax errors (the file was read only in part)", import: "imports of the repo that do not resolve (what they bring is not linked)", ruta: "route paths that could not be read (no endpoint for them)", prefijo: "mount prefixes that could not be read or routers never mounted (their routes may lack a prefix)" };
  for (const [t, xs] of Object.entries(lectura) as Array<[keyof typeof lectura, string[]]>) {
    const n = new Set(xs.map((x) => x.slice(0, x.indexOf("#L")))).size;
    if (xs.length) avisos.push(`${n} ${n === 1 ? "file has" : "files have"} ${xs.length} ${QUE_LECTURA[t]}; see \`lectura.${t}\` and \`flowbrain fidelity --signal lectura\``);
  }
  // Confianza (dec. 298): de dónde sale cada relación que el grafo afirma. Va aparte de los porcentajes de arriba, que
  // dicen cuánto se leyó y conectó: un 100 % conectado por extractores no es lo mismo que un 100 % leído por el parser.
  const porOrigen: Record<string, number> = {};
  for (const a of fidelidadDeArchivos(ctx).archivos) for (const [o, n] of Object.entries(a.porOrigen)) porOrigen[o] = (porOrigen[o] ?? 0) + n;
  const confianza = {
    valor: confianzaDeOrigenes(porOrigen),
    porOrigen: Object.fromEntries(Object.entries(porOrigen).sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).map(([o, n]) => [o, { relaciones: n, peso: CONFIANZA_POR_ORIGEN[o] ?? 0.5, que: QUE_ES_ORIGEN[o] ?? o }])),
    nota: "coverage (the percentages above) says how much was read and linked; confidence says how sure the linked relations are, by origin. Read both",
  };
  return {
    herramienta: "cobertura",
    confianza,
    // Del lado que llama (un front, o un servicio que consume a otro).
    pantallas: lado?.pantallas !== undefined ? { total: lado.pantallas, conLlamadas: lado.pantallas - (lado.pantallasSinLlamadas ?? 0), pct: pct(lado.pantallas - (lado.pantallasSinLlamadas ?? 0), lado.pantallas) } : null,
    funcionalidadesSinLlamadas: lado?.funcionalidadesSinLlamadas?.length ?? 0,
    llamadasHttp: { total: http, conRuta: http - sinRuta, pct: pct(http - sinRuta, http) },
    // Del lado que atiende.
    endpoints: { total: r.endpoints, conMetodo, pctConMetodo: pct(conMetodo, r.endpoints), lleganATabla: conMetodo - r.sinLlegarATabla, pctLleganATabla: pct(conMetodo - r.sinLlegarATabla, r.endpoints) },
    endpointsConLlamadasPorResolver: r.conLlamadasPorResolver,
    llamadasSinResolver: r.sinResolverEnTotal,
    despachos: {
      total: despachosTotal,
      sinResolver: despSin.length,
      ejemplos: despSin.slice(0, 10).map((d) => `${d.archivo}#L${d.linea} ${d.desde}: ${d.llamada} (${d.candidatos} implementations${d.motivo === "variable" ? ", unresolved variable" : ", caller does not say what it passes"})`),
    },
    efectosExternos: { total: efectos.total, clasificados: efectos.total - efectos.sinClasificar.length, pct: pct(efectos.total - efectos.sinClasificar.length, efectos.total), sinClasificar: efectos.sinClasificar.slice(0, 20) },
    envoltura: {
      endpoints: env.endpoints,
      conEnvoltura: env.conEnvoltura,
      pct: pct(env.conEnvoltura, env.endpoints),
      piezas: [...piezas.values()].sort((a, b) => b.endpoints - a.endpoints || cmp(a.ev, b.ev)).map((w) => `${w.nombre} (${w.rol}) ${w.ev}: ${w.endpoints} endpoints`),
      sinLector: env.sinLector.sort(cmp),
    },
    caminoDeError: { llamadas: error.llamadas, siFalla: error.siFalla, manejadores: [...roles].sort(cmp).slice(0, 20), totalManejadores: roles.size, sinLector: error.sinLector.sort(cmp) },
    accesosATablas: { total: ix.accesos.total, conColumnas: ix.accesos.conColumnas, pct: pct(ix.accesos.conColumnas, ix.accesos.total) },
    // Tablas con su definición (columnas): las que faltan son un ORM o una convención que hay que enseñarle con un extractor.
    tablas: { total: tablas.length, conColumnas: tablas.length - sinColumnas.length, pct: pct(tablas.length - sinColumnas.length, tablas.length), sinColumnas: sinColumnas.slice(0, 30).map((n) => n.nombre) },
    extractores: extractores.map((e) => ({ extractor: `${e.repo}/${e.extractor}`, aceptados: Object.fromEntries(Object.entries(e.aceptados).filter(([, n]) => n)), rechazados: e.rechazados, ...(e.error ? { error: e.error } : {}), ...(e.caida ? { caida: true } : {}), ...(e.bloqueado ? { bloqueado: e.bloqueado } : {}), ...(e.previa ? { previa: true } : {}) })),
    controles: { total: (p.controles ?? []).length, fallan },
    // El perfil de cada repo y los frameworks reconocidos: reglas con sus coincidencias, cobertura y vigencia (dec. 285-287).
    ...(ctx.perfiles?.length ? { perfil: resumenDelPerfil(ctx.perfiles) } : {}),
    ...(Object.values(lectura).some((x) => x.length) ? { lectura: Object.fromEntries(Object.entries(lectura).filter(([, x]) => x.length)) } : {}),
    ...(listados.length
      ? {
          archivosNoLeidos: listados.map((l) => ({
            repo: l.repo,
            listado: l.fuente,
            grandes: l.omitidos.grandes,
            minificados: l.omitidos.minificados,
            carpetasSalteadas: l.omitidos.carpetas.map((c) => (c.archivos !== undefined ? `${c.carpeta}/ (${c.archivos} files)` : `${c.carpeta}/`)),
            nombresNoCitables: l.omitidos.nombres,
            symlinksNoSeguidos: l.omitidos.symlinks,
          })),
        }
      : {}),
    avisos,
  };
}
