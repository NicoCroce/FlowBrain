import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { leerGrafo,
  ARCHIVO_REGISTRO,
  cerebroLiviano,
  cmp,
  ConsultaError,
  crucesDelRegistro,
  deriva,
  derivaCruzadaDe,
  fidelidad,
  type FidelidadParams,
  contratoDeEndpoint,
  impactoCruzado,
  impactoDe,
  leerRegistro,
  paridadEntre,
  pistas,
  recorrido,
  resumenConexiones,
  riesgo,
  usosEntreCerebros,
  type CerebroLiviano,
  type Contexto,
  type Cruce,
  type CrucesDeRecorrido,
  type DerivaCruzada,
  type Graph,
  type PasoDeRecorrido,
  type Registro,
} from "@flowbrain/core";
import { cargadorConCache, type CerebroResuelto, type Multi } from "./server.js";

/** Todos los textos de un JSON (valores y claves), con una pila explícita: lo que antes se buscaba con `includes`. */
export function textosDe(x: unknown): Set<string> {
  const out = new Set<string>();
  const pila: unknown[] = [x];
  while (pila.length) {
    const v = pila.pop();
    if (typeof v === "string") out.add(v);
    else if (Array.isArray(v)) for (const y of v) pila.push(y);
    else if (v && typeof v === "object") for (const [k, y] of Object.entries(v)) { out.add(k); pila.push(y); }
  }
  return out;
}

const mtime = (p: string) => stat(p).then((s) => s.mtimeMs, () => 0);

/**
 * Varios cerebros detrás de un servidor. El contexto completo se carga solo del cerebro consultado; de los vecinos
 * (los que tienen la comunicación activa con él) se lee una versión liviana, para pistas y cruces. El registro se
 * relee cuando cambia: prender o apagar la comunicación no requiere reiniciar el servidor ni reindexar.
 */
export function crearMulti(carpeta: string, opciones: { cwd?: string; sincronizar?: (raiz: string) => Promise<unknown> } = {}): Multi & { conexiones(cerebro?: string): Promise<unknown>; registro(): Promise<Registro>; cruzadas(cerebro?: string): Promise<DerivaCruzada> } {
  let reg: { m: number; r: Registro } | null = null;
  const registro = async () => {
    const m = await mtime(join(carpeta, ARCHIVO_REGISTRO));
    if (!reg || reg.m !== m) reg = { m, r: await leerRegistro(carpeta) };
    return reg.r;
  };
  const cargadores = new Map<string, () => Promise<Contexto>>();
  const cargador = (raiz: string) => {
    if (!cargadores.has(raiz)) cargadores.set(raiz, cargadorConCache(raiz, opciones.sincronizar ? () => opciones.sincronizar!(raiz) : undefined));
    return cargadores.get(raiz)!;
  };
  const livianos = new Map<string, { m: number; c: CerebroLiviano }>();
  const liviano = async (nombre: string, raiz: string): Promise<CerebroLiviano | null> => {
    const m = await mtime(join(raiz, "_build/graph.json"));
    if (!m) return null;
    const previo = livianos.get(raiz);
    if (previo && previo.m === m && previo.c.nombre === nombre) return previo.c;
    const graph = (await leerGrafo(raiz));
    const dir = join(raiz, "_build/extraction");
    const extracciones = await Promise.all((await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp).map((n) => readFile(join(dir, n), "utf8")));
    const dirA = join(raiz, "_build/files");
    const archivos = await Promise.all((await readdir(dirA).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort(cmp).map((n) => readFile(join(dirA, n), "utf8")));
    const c = cerebroLiviano(nombre, graph, extracciones, archivos);
    livianos.set(raiz, { m, c });
    return c;
  };
  const elegir = async (nombre?: string) => {
    const r = await registro();
    const c = nombre ? r.cerebro(nombre) : (r.deDirectorio(opciones.cwd ?? process.cwd()) ?? r.cerebros[0]!);
    if (!c) throw new ConsultaError("nodo_inexistente", `no such brain: ${nombre}; available: ${r.cerebros.map((x) => x.nombre).join(", ")}`);
    return { r, c };
  };
  /** El cerebro y sus vecinos en versión liviana; los vecinos sin compilar se saltean. */
  const vecindario = async (r: Registro, nombre: string, raiz: string) => {
    const propio = await liviano(nombre, raiz);
    const vecinos: CerebroLiviano[] = [];
    for (const v of r.vecinos(nombre)) {
      const l = await liviano(v.nombre, v.raiz);
      if (l) vecinos.push(l);
    }
    return { propio, vecinos };
  };

  /** Todos los cruces del registro, con los cerebros que estén compilados. Una llamada se cruza contra todos los vecinos de su cerebro a la vez. */
  const crucesDe = async (r: Registro) => (await todoDe(r)).cruces;
  // Cruces y usos entre cerebros, en caché mientras no cambien el registro ni ningún cerebro (H9, dec. 303): antes se
  // rehacían en cada consulta (0,35–0,8 s por llamada con varios cerebros). Cada liviano ya se relee solo si cambió su
  // grafo, así que los mismos objetos quieren decir los mismos datos.
  let todo: { r: Registro; ls: CerebroLiviano[]; cruces: ReturnType<typeof crucesDelRegistro>; usos?: ReturnType<typeof usosEntreCerebros> } | null = null;
  const todoDe = async (r: Registro) => {
    const ls: CerebroLiviano[] = [];
    for (const x of r.cerebros) {
      const l = await liviano(x.nombre, x.raiz);
      if (l) ls.push(l);
    }
    if (!todo || todo.r !== r || todo.ls.length !== ls.length || todo.ls.some((l, i) => l !== ls[i])) todo = { r, ls, cruces: crucesDelRegistro(ls, r.comunicados, r.conexiones, r.internas) };
    const t = todo;
    return { cruces: t.cruces, livianos: t.ls, usos: () => (t.usos ??= usosEntreCerebros(t.ls)) };
  };

  /**
   * Lo que une al cerebro `nombre` con otros por paquetes: los componentes suyos que dibujan otros cerebros (de los
   * nodos en `ids`) y los componentes de otros cerebros que dibujan sus pantallas (las de `ids`). Un import nombra el
   * paquete sin dudas, así que no depende de la comunicación entre cerebros.
   */
  const porPaquetes = async (r: Registro, nombre: string, ids: (id: string) => boolean) => {
    const { livianos, usos } = await todoDe(r);
    const u = usos();
    const out: Record<string, unknown> = {};
    const entran = u.componentes.filter((x) => x.hacia.cerebro === nombre && ids(x.hacia.componente));
    if (entran.length) {
      const por = new Map<string, { pantallas: Set<string>; servicios: Set<string>; componentes: Set<string>; funcionalidades: Map<string, string> }>();
      for (const x of entran) {
        const b = por.get(x.desde.cerebro) ?? por.set(x.desde.cerebro, { pantallas: new Set(), servicios: new Set(), componentes: new Set(), funcionalidades: new Map() }).get(x.desde.cerebro)!;
        b.componentes.add(x.hacia.componente);
        if (!x.desde.pantallas.length) b.servicios.add(x.desde.svc);
        const fd = livianos.find((l) => l.nombre === x.desde.cerebro)?.funcionalidadesDe ?? {};
        for (const p of x.desde.pantallas) {
          b.pantallas.add(p);
          for (const f of fd[p] ?? []) b.funcionalidades.set(f.id, f.nombre);
        }
      }
      out["usadoEnOtrosCerebros"] = [...por.entries()].sort(([a], [b]) => cmp(a, b)).map(([cerebro, b]) => ({
        cerebro,
        componentes: [...b.componentes].sort(cmp),
        funcionalidades: [...b.funcionalidades.entries()].sort(([a], [b2]) => cmp(a, b2)).map(([id, n]) => ({ id, nombre: n })),
        pantallas: { total: b.pantallas.size, lista: [...b.pantallas].sort(cmp) },
        ...(b.servicios.size ? { servicios: [...b.servicios].sort(cmp) } : {}),
      }));
    }
    const dependen = u.dependencias.filter((x) => x.hacia.cerebro === nombre && ids(x.hacia.nodo));
    if (dependen.length) out["dependenDesdeOtrosCerebros"] = dependen.map((x) => ({ cerebro: x.desde.cerebro, desde: x.desde.svc, paquete: x.hacia.paquete, ev: x.desde.evidencia }));
    const salen = u.componentes.filter((x) => x.desde.cerebro === nombre && x.desde.pantallas.some(ids));
    if (salen.length) {
      const por = new Map<string, { cerebro: string; componente: string; ev: string; pantallas: Set<string> }>();
      for (const x of salen) {
        const k = `${x.hacia.cerebro}/${x.hacia.componente}`;
        const v = por.get(k) ?? por.set(k, { cerebro: x.hacia.cerebro, componente: x.hacia.componente, ev: x.desde.evidencia, pantallas: new Set() }).get(k)!;
        for (const p of x.desde.pantallas) if (ids(p)) v.pantallas.add(p);
      }
      const lista = [...por.values()].sort((a, b) => cmp(a.cerebro + a.componente, b.cerebro + b.componente));
      out["usaDeOtrosCerebros"] = { total: lista.length, componentes: lista.map((v) => ({ cerebro: v.cerebro, componente: v.componente, ev: v.ev, pantallas: [...v.pantallas].sort(cmp) })) };
    }
    return out;
  };

  /**
   * El impacto de unos endpoints de `cerebro`, siguiendo a quien los llama de cerebro en cerebro. Una llamada desde una
   * pantalla deja afectadas la pantalla y sus funcionalidades; una llamada desde otro back (sin pantalla) deja afectado
   * lo que, en ese cerebro, llega a la línea que llama (sus endpoints, pantallas y funcionalidades), y desde esos
   * endpoints sigue el salto siguiente, sin repetir un endpoint: termina cuando no queda frente (dec. 264; antes, 4
   * saltos sin aviso).
   */
  const impactoEnCadena = async (r: Registro, cerebro: string, endpoints: string[]) => {
    const { cruces, livianos } = await todoDe(r);
    const out: Array<Record<string, unknown>> = [];
    const vistos = new Set(endpoints.map((e) => `${cerebro}/${e}`));
    let frente: Array<{ cerebro: string; endpoints: string[]; via: string | null }> = [{ cerebro, endpoints, via: null }];
    for (let salto = 1; frente.length; salto++) {
      const siguiente: typeof frente = [];
      for (const f of frente) {
        for (const x of impactoCruzado(f.cerebro, f.endpoints, cruces.cruces, livianos.filter((l) => l.nombre !== f.cerebro))) {
          // Lo que alcanza, en su cerebro, cada llamada que no sale de una pantalla: quién llega a esa línea.
          const alcance = { endpoints: new Set<string>(), funcionalidades: new Set<string>(), pantallas: new Set<string>() };
          const reg = r.cerebros.find((y) => y.nombre === x.cerebro);
          if (reg && x.servicios.length) {
            const ctxX = await cargador(reg.raiz)();
            for (const sv of x.servicios) {
              const m = /^(repo-[a-z0-9-]+):([^#]+)#L(\d+)/.exec(sv.ev);
              if (!m) continue;
              try {
                const rr = riesgo(ctxX, { diff: `--- a/${m[2]}\n+++ b/${m[2]}\n@@ -${m[3]} +${m[3]} @@\n`, repo: m[1]!, budget_tokens: null }) as { endpoints?: string[]; funcionalidades?: string[]; pantallas?: string[] };
                for (const e of rr.endpoints ?? []) alcance.endpoints.add(e);
                for (const e of rr.funcionalidades ?? []) alcance.funcionalidades.add(e);
                for (const e of rr.pantallas ?? []) alcance.pantallas.add(e);
              } catch {
                /* la línea ya no está en el índice: queda solo el servicio */
              }
            }
          }
          const nuevos = [...alcance.endpoints].filter((e) => !vistos.has(`${x.cerebro}/${e}`));
          for (const e of nuevos) vistos.add(`${x.cerebro}/${e}`);
          if (nuevos.length) siguiente.push({ cerebro: x.cerebro, endpoints: nuevos, via: f.cerebro });
          out.push({
            salto,
            cerebro: x.cerebro,
            ...(f.via ? { porQue: `calls endpoints of ${f.cerebro} reached from ${f.via}` } : {}),
            funcionalidades: x.funcionalidades,
            pantallas: { total: x.pantallas.length, lista: x.pantallas.map((p) => ({ id: p.id, endpoints: p.endpoints, ev: p.ev })) },
            ...(x.servicios.length ? { servicios: { total: x.servicios.length, lista: x.servicios } } : {}),
            ...(alcance.endpoints.size || alcance.funcionalidades.size
              ? { alcanceDeLosServicios: { endpoints: [...alcance.endpoints].sort(cmp), funcionalidades: [...alcance.funcionalidades].sort(cmp), pantallas: [...alcance.pantallas].sort(cmp) } }
              : {}),
          });
        }
      }
      frente = siguiente;
    }
    return out;
  };

  /** Lo que cruza de cerebro visto desde uno, para `deriva`: con los vecinos que estén compilados. */
  const cruzadasDe = async (r: Registro, nombre: string) => {
    const vecinos = (await todoDe(r)).livianos.map((l) => l.nombre).filter((n) => n !== nombre && r.comunicados(nombre, n));
    // El contrato de los endpoints de cada vecino, para comparar los campos de lo que este cerebro les manda.
    const contextos = new Map<string, Contexto>();
    for (const v of vecinos) {
      const reg = r.cerebro(v);
      if (reg) contextos.set(v, await cargador(reg.raiz)());
    }
    return { ...derivaCruzadaDe(nombre, await crucesDe(r), vecinos), contratoDe: (cerebro: string, endpoint: string) => (contextos.has(cerebro) ? contratoDeEndpoint(contextos.get(cerebro)!, endpoint) : null) };
  };

  /**
   * Lo que `recorrido` necesita para cruzar de cerebro desde `nombre`: las llamadas suyas que atiende otro y, para
   * seguir, el recorrido de ese endpoint en su cerebro (que a su vez puede cruzar a un tercero). Los contextos de los
   * cerebros alcanzables se cargan antes, porque el recorrido es sincrónico; también el de `nombre`, si otro cerebro
   * le devuelve la llamada. Un endpoint que ya se está recorriendo no se vuelve a expandir (dos servicios que se
   * llaman entre sí). Lo que no se puede seguir vuelve con su motivo: el paso que llama lo avisa.
   */
  const crucesDeRecorrido = async (r: Registro, nombre: string): Promise<CrucesDeRecorrido | null> => {
    const cruces = (await crucesDe(r)).cruces;
    const salientesDe = (n: string) => new Map(cruces.filter((x) => x.desde.cerebro === n).map((x) => [x.desde.evidencia, { cerebro: x.hacia.cerebro, endpoint: x.hacia.endpoint }]));
    if (!salientesDe(nombre).size) return null;
    const contextos = new Map<string, Contexto>();
    const sinCompilar = new Set<string>();
    const cola = [nombre];
    for (let i = 0; i < cola.length; i++) {
      for (const d of new Set([...salientesDe(cola[i]!).values()].map((x) => x.cerebro))) {
        const reg = r.cerebro(d);
        if (!reg || contextos.has(d) || sinCompilar.has(d)) continue;
        try {
          contextos.set(d, await cargador(reg.raiz)());
          cola.push(d);
        } catch {
          // El toque queda, sin lo que ejecuta del otro lado; el paso que llama lo avisa.
          sinCompilar.add(d);
        }
      }
    }
    const enCurso = new Set<string>();
    const para = (n: string): CrucesDeRecorrido => ({
      salientes: salientesDe(n),
      abrir(endpoint) {
        const k = `${n}/${endpoint}`;
        // Si ya está en curso (se llegó por `seguir`), lo cierra quien lo abrió.
        if (enCurso.has(k)) return () => {};
        enCurso.add(k);
        return () => enCurso.delete(k);
      },
      seguir(cerebro, endpoint) {
        const ctxD = contextos.get(cerebro);
        const k = `${cerebro}/${endpoint}`;
        if (!ctxD) return { noSeguido: "sin_compilar" };
        if (enCurso.has(k)) return { noSeguido: "en_curso" };
        enCurso.add(k);
        try {
          const res = recorrido(ctxD, { desde: endpoint, budget_tokens: null, cruzadas: para(cerebro) }) as { pasos?: PasoDeRecorrido[]; envueltoPor?: string[] };
          return res.pasos?.length ? { pasos: res.pasos, ...(res.envueltoPor ? { envueltoPor: res.envueltoPor } : {}) } : { noSeguido: "sin_recorrido" };
        } catch {
          return { noSeguido: "sin_recorrido" };
        } finally {
          enCurso.delete(k);
        }
      },
    });
    return para(nombre);
  };

  return {
    registro,
    /**
     * Paridad con cada servicio en su cerebro. Cada lado se nombra `cerebro/svc-x`, o solo `cerebro` si ese cerebro
     * tiene un único servicio con endpoints o pantallas; sin cerebro, es un servicio del cerebro consultado.
     */
    async paridad(args: { viejo: string; nuevo: string; budget_tokens?: number | null }, nombre?: string) {
      const r = await registro();
      const lado = async (ref: string) => {
        const i = ref.indexOf("/");
        const partido = i > 0 && r.cerebro(ref.slice(0, i)) ? { cerebro: ref.slice(0, i), svc: ref.slice(i + 1) } : r.cerebro(ref) ? { cerebro: ref, svc: "" } : null;
        const c = partido ? r.cerebro(partido.cerebro)! : (await elegir(nombre)).c;
        const ctx = await cargador(c.raiz)();
        if (partido && !partido.svc) {
          const svcs = ctx.graph.nodes.filter((n) => n.tipo === "svc" && (ctx.salientes.get(n.id) ?? []).some((e) => e.verbo === "contiene")).map((n) => n.id).sort(cmp);
          if (svcs.length !== 1) throw new ConsultaError("parametro_invalido", `brain ${c.nombre} has ${svcs.length} services with endpoints or screens${svcs.length ? ` (${svcs.join(", ")})` : ""}: say which one, as ${c.nombre}/svc-…`);
          return { ctx, svc: svcs[0]!, cerebro: c.nombre };
        }
        return { ctx, svc: partido ? partido.svc : ref, cerebro: c.nombre };
      };
      return paridadEntre(await lado(args.viejo), await lado(args.nuevo), args.budget_tokens);
    },
    async cruzadas(nombre?: string) {
      const { r, c } = await elegir(nombre);
      return cruzadasDe(r, c.nombre);
    },
    descripcion: [
      "This server has several brains, each with its own repos. By default it queries the brain of the repo you are in; pass `cerebro` to query another one. Every response says which `cerebro` (brain) it came from.",
      "If the response includes `otrosCerebros`, there is something with the same name in another brain: tell the user in one line (which brain and what you found) and query it only if the task needs it or the user asks.",
      "`llamadoDesdeOtrosCerebros` are real HTTP calls from another brain to an endpoint in the response: count them as affected by a change; if they include `pantallas`, those are the screens of the other brain that depend on that endpoint. `sinRevisar: true` marks a brain indexed without human review: say so when citing its data.",
      "In `impacto`, `enOtrosCerebros` follows the change into the brains that call the reached endpoints: their features and screens are affected too. `servicios` are calls that do not come from a screen (a job, another back end); `alcanceDeLosServicios` is what, in that brain, reaches those calls, and from there the impact continues to the next hop (`salto` 2, 3…).",
      "`llamaAOtrosCerebros` are the endpoints of another brain called by the screens in the response: the other half of the screen or feature; to see what they execute, use `recorrido` with that endpoint and `cerebro`.",
      "`recorrido` crosses brains on its own: a method whose HTTP call is served by another brain shows it in `toca` (`llama_a <brain>/<endpoint>`) and the steps that follow with `cerebro: <brain>` are what that endpoint executes there (its wrapping, in the first one's `envueltoPor`), down to its tables. Their evidence belongs to that brain's repos.",
      "`conexiones` summarizes which services of one brain call services of another.",
      "`paridad` compares services of different brains: name each side as `brain/svc-x`, or just `brain` if it has a single service. This is the case of a migration with the old system in one brain and the new one in another.",
      "`deriva` cross-references brains: `atendidasEnOtrosCerebros` are calls of this brain served by an endpoint of another (they are not drift); `llamadasSinEndpoint` keeps only those served neither by this brain nor by the connected ones; an endpoint called from another brain is not listed as uncalled, and `consumidoresIndexados` includes those of other brains as `brain/service`. The fields of a call served by another brain are compared with the endpoint contract in that brain (`camposQueNoCoinciden` includes `cerebro`).",
      "`usadoEnOtrosCerebros` are components of this brain (a design system, a library) that render screens of another brain: a change in them affects those screens, and with them their features. `usaDeOtrosCerebros` are the components of another brain that render the screens in the response. `dependenDesdeOtrosCerebros`: repos of another brain whose manifest declares a dependency on a package of this one. They come from imports and manifests, regardless of the communication between brains.",
    ].join("\n"),
    async resolver(nombre?: string): Promise<CerebroResuelto> {
      const { r, c } = await elegir(nombre);
      const ctx = await cargador(c.raiz)();
      return {
        ctx,
        nombre: c.nombre,
        sinRevisar: !c.curado,
        async anotar(herramienta, args, resultado) {
          // Los textos de la respuesta (valores y claves) en un Set: preguntar si un id aparece es O(1), no una búsqueda en
          // todo el JSON por cada id (H9, dec. 303).
          const textos = textosDe(resultado);
          const esta = (id: string) => textos.has(id);
          // Por paquetes (un sistema de diseño en otro cerebro): no depende de la comunicación.
          const pieza0 = (resultado as { pieza?: unknown } | null)?.pieza;
          const enRespuesta =
            herramienta === "impacto" && typeof pieza0 === "string"
              ? (id: string) => id === pieza0 || id.startsWith(`${pieza0}:componente:`) || esta(id)
              : esta;
          const paquetes = r.cerebros.length > 1 ? await porPaquetes(r, c.nombre, enRespuesta) : {};
          // La deriva se rehace con lo que cruza: sin eso, todo lo que un front llama figura como "sin endpoint".
          if (herramienta === "deriva" && r.cerebros.length > 1) return { ...deriva(ctx, { ...(args as { nodo?: string; budget_tokens?: number | null }), cruzadas: await cruzadasDe(r, c.nombre) }), ...paquetes };
          // La fidelidad también, con la regla del visor: una llamada que atiende otro cerebro o que es interna cuenta
          // como unida, y una con ruta que no atiende nadie, como falta. Sin eso la consola y el visor dan puntajes distintos.
          if (herramienta === "fidelidad" && r.cerebros.length > 1) {
            const x = await cruzadasDe(r, c.nombre);
            return { ...(fidelidad(ctx, { ...(args as FidelidadParams), cruzadas: new Set([...x.salientes.keys(), ...(x.internas ?? [])]) }) as object), ...paquetes };
          }
          // El recorrido sigue en el cerebro que atiende cada llamada que cruza (dec. 319): se rehace con los cruces.
          let cruzado: Record<string, unknown> = {};
          if (herramienta === "recorrido" && r.cerebros.length > 1) {
            const x = await crucesDeRecorrido(r, c.nombre);
            if (x) cruzado = recorrido(ctx, { ...(args as { desde: string; budget_tokens?: number | null }), cruzadas: x }) as Record<string, unknown>;
          }
          const { propio, vecinos } = await vecindario(r, c.nombre, c.raiz);
          if (!propio || !vecinos.length) return { ...paquetes, ...cruzado };
          const extra: Record<string, unknown> = { ...paquetes, ...cruzado };
          const ps = pistas(args, vecinos);
          if (ps.length) extra["otrosCerebros"] = ps;
          // El impacto sigue en los cerebros que llaman a los endpoints alcanzados: sus pantallas y funcionalidades.
          const pieza = (resultado as { pieza?: unknown } | null)?.pieza;
          if (herramienta === "impacto" && typeof pieza === "string") {
            const completo = impactoDe(ctx, { pieza, budget_tokens: null }) as { pieza: string; tipo: string; tecnicas: Array<{ id: string; tipo: string }> };
            const eps = [...(completo.tipo === "endpoint" ? [completo.pieza] : []), ...completo.tecnicas.filter((t) => t.tipo === "endpoint").map((t) => t.id)];
            const cruzado = eps.length ? await impactoEnCadena(r, c.nombre, eps) : [];
            if (cruzado.length) extra["enOtrosCerebros"] = cruzado;
            return extra;
          }
          // Llamadas desde otros cerebros a endpoints que aparecen en esta respuesta.
          const todos = (await crucesDe(r)).cruces;
          const entrantes: Cruce[] = todos.filter((x) => x.hacia.cerebro === c.nombre && esta(x.hacia.endpoint));
          // Y la otra mitad: lo que las pantallas de la respuesta (una pantalla, las de una funcionalidad) llaman en otro cerebro.
          const salientes = todos.filter((x) => x.desde.cerebro === c.nombre && x.desde.pantallas.some(esta));
          if (salientes.length) {
            const porEndpoint = new Map<string, { cerebro: string; endpoint: string; ev: string; pantallas: Set<string> }>();
            for (const x of salientes) {
              const k = `${x.hacia.cerebro}/${x.hacia.endpoint}`;
              const v = porEndpoint.get(k) ?? porEndpoint.set(k, { cerebro: x.hacia.cerebro, endpoint: x.hacia.endpoint, ev: x.desde.evidencia, pantallas: new Set() }).get(k)!;
              for (const p of x.desde.pantallas) if (esta(p)) v.pantallas.add(p);
            }
            const lista = [...porEndpoint.values()].sort((a, b) => cmp(a.cerebro + a.endpoint, b.cerebro + b.endpoint));
            extra["llamaAOtrosCerebros"] = { total: lista.length, llamadas: lista.map((v) => ({ cerebro: v.cerebro, endpoint: v.endpoint, ev: v.ev, pantallas: [...v.pantallas].sort(cmp) })) };
          }
          if (entrantes.length) {
            extra["llamadoDesdeOtrosCerebros"] = { total: entrantes.length, llamadas: entrantes.map((x) => ({ endpoint: x.hacia.endpoint, cerebro: x.desde.cerebro, desde: x.desde.svc, ev: x.desde.evidencia, ...(x.desde.pantallas.length ? { pantallas: x.desde.pantallas } : {}) })) };
          }
          return extra;
        },
      };
    },
    async conexiones(nombre?: string) {
      const { r, c } = await elegir(nombre);
      const { propio, vecinos } = await vecindario(r, c.nombre, c.raiz);
      if (!propio) throw new ConsultaError("parametro_invalido", `brain ${c.nombre} is not compiled: run flowbrain brains apply`);
      const mios = (x: { desde: { cerebro: string }; hacia: { cerebro: string } }) => x.desde.cerebro === c.nombre || x.hacia.cerebro === c.nombre;
      const global = await crucesDe(r);
      const todos = global.cruces.filter(mios);
      // Disputadas que tocan a este cerebro: las que salen de él y las que lo tienen entre sus destinos posibles.
      const disputadas = global.entreCerebros.filter((d) => d.cerebro === c.nombre || d.candidatos.some((k) => k.startsWith(`${c.nombre}/`)));
      const ambiguas = crucesDelRegistro([propio, ...vecinos], (a, b) => (a === c.nombre || b === c.nombre) && r.comunicados(a, b), r.conexiones, r.internas).ambiguas;
      const resumen = resumenConexiones(todos, r.conexiones.filter(mios).filter((x) => r.comunicados(x.desde.cerebro, x.hacia.cerebro)));
      const apagados = r.cerebros.filter((x) => x.nombre !== c.nombre && !r.comunicados(c.nombre, x.nombre)).map((x) => x.nombre);
      // Por paquetes: componentes que una pantalla toma de una librería de otro cerebro y dependencias declaradas.
      const u = (await todoDe(r)).usos();
      const pares = new Map<string, { desde: string; hacia: string; paquetes: Set<string>; componentes: Set<string>; pantallas: Set<string>; ejemplo: string }>();
      const par = (desde: string, hacia: string, ev: string) => pares.get(`${desde}\u0000${hacia}`) ?? pares.set(`${desde}\u0000${hacia}`, { desde, hacia, paquetes: new Set(), componentes: new Set(), pantallas: new Set(), ejemplo: ev }).get(`${desde}\u0000${hacia}`)!;
      for (const x of u.dependencias) if (mios(x)) par(`${x.desde.cerebro}/${x.desde.svc}`, `${x.hacia.cerebro}/${x.hacia.nodo}`, x.desde.evidencia).paquetes.add(x.hacia.paquete);
      for (const x of u.componentes) {
        if (!mios(x)) continue;
        const dueño = x.hacia.componente.slice(0, x.hacia.componente.indexOf(":componente:"));
        const v = par(`${x.desde.cerebro}/${x.desde.svc}`, `${x.hacia.cerebro}/${dueño}`, x.desde.evidencia);
        v.componentes.add(x.hacia.componente);
        x.desde.pantallas.forEach((p) => v.pantallas.add(p));
      }
      const porPaquete = [...pares.values()].sort((a, b) => cmp(a.desde + a.hacia, b.desde + b.hacia)).map((v) => ({ desde: v.desde, hacia: v.hacia, paquetes: [...v.paquetes].sort(cmp), componentes: v.componentes.size, pantallas: v.pantallas.size, ejemplo: v.ejemplo }));
      return {
        cerebro: c.nombre,
        comunicadoCon: vecinos.map((v) => v.nombre),
        conexiones: resumen,
        ...(porPaquete.length ? { porPaquetes: porPaquete } : {}),
        avisos: [
          ...resumen.filter((x) => x.declarada && x.llamadas === 0).map((x) => `declared connection with no calls backing it: ${x.desde} → ${x.hacia}`),
          ...resumen.filter((x) => !x.declarada).map((x) => `calls detected without a declared connection: ${x.desde} → ${x.hacia} (${x.llamadas})`),
          ...(ambiguas ? [`${ambiguas} calls match several endpoints of the same brain: they are not linked to any`] : []),
          ...(disputadas.length ? [`${disputadas.length} calls match endpoints of more than one brain and were not linked to any: declare which service each URL base goes to (flowbrain evidence lists them)`] : []),
          ...(apagados.length ? [`communication disabled with: ${apagados.join(", ")}`] : []),
        ],
      };
    },
  };
}
