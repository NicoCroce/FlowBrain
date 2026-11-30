import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { ROLES_ENVOLTURA, ALCANCES_ENVOLTURA } from "@flowbrain/core";
import { NOMBRES_FILTROS, partesDePlantilla } from "./plantilla.js";

/**
 * El perfil del proyecto (dec. 285): reglas declarativas sobre la base sintáctica que dicen lo que la sintaxis no dice
 * y es propio de cada repo (qué es cada pieza y en qué capa está, qué declara un endpoint, qué es un punto de entrada,
 * cómo se une un despacho con su destino, qué llamada es un acceso a datos, qué es una guarda). Lo escribe un modelo
 * (o una persona) una vez, después de estudiar el repo; vive en `<cerebro>/profiles/<repo>.yaml`, se versiona y se lee
 * en un diff. No es un programa: FlowBrain lo aplica, cuenta las coincidencias de cada regla y comprueba en cada
 * corrida si quedó viejo.
 */

export const CARPETA_PERFILES = "profiles";
export const RUTA_INFORME_PERFIL = (repo: string) => `_build/profile/${repo}.json`;
export const VERSION_PERFIL = 1;

const comodines = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);
const plantillas = z.union([z.string(), z.array(z.string()).min(1)]);

/** A qué piezas aplica: todas las condiciones juntas. Una pieza es un archivo, una clase, un método o una función. */
export const SelectorSchema = z
  .object({
    /** Comodín sobre la ruta del archivo (`src/**\/controllers/**`). */
    ruta: comodines.optional(),
    /** Comodín sobre el nombre del símbolo (`*UseCase.execute`, `execute_use_case`). */
    simbolo: comodines.optional(),
    /** Comodín sobre la clase (la del método, o la propia clase). */
    clase: comodines.optional(),
    /** Comodín sobre una anotación, decorador o atributo de la pieza o de su clase (`Injectable`, `app.get`). */
    anotacion: comodines.optional(),
    /** Comodín sobre una base de la clase (lo que extiende o implementa: `Model`, `*Repository`). */
    hereda: comodines.optional(),
    tipo: z.enum(["clase", "interfaz", "metodo", "funcion"]).optional(),
  })
  .strict()
  .refine((s) => Object.keys(s).length > 0, "a selector needs at least one condition");
export type Selector = z.infer<typeof SelectorSchema>;

export const CAPAS_PERFIL = ["entrada", "logica", "dominio", "datos", "interfaz", "sin_capa"] as const;

const ReglaCapa = z
  .object({
    capa: z.enum(CAPAS_PERFIL),
    donde: SelectorSchema,
    /** Por qué (para quien lee el diff). */
    nota: z.string().optional(),
  })
  .strict();

const comun = {
  /** Único en el perfil: así se nombra en el informe, en el MCP y en el origen de cada dato. */
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "id: lowercase letters, digits, - and _"),
  nota: z.string().optional(),
  /** Restringe las coincidencias a piezas de este selector (el método o función donde está la llamada o la anotación). */
  en: SelectorSchema.optional(),
  /** Condiciones extra sobre los valores de la coincidencia: `{ "{a0}": "/*" }` (el primer argumento empieza con `/`). */
  si: z.record(z.string(), z.string()).optional(),
};
/** Dónde se busca: una anotación del símbolo (o de su clase) o una llamada (`receptor.nombre`). */
const dondeBusca = {
  anotacion: comodines.optional(),
  llamada: comodines.optional(),
};

const ReglaEndpoint = z
  .object({
    ...comun,
    ...dondeBusca,
    tipo: z.literal("endpoint"),
    /** Método HTTP: fijo (`GET`) o plantilla (`{nombre|sin_sufijo:Mapping|mayusculas}`). */
    verbo: z.string().min(1),
    /** Ruta (o rutas alternativas: la primera que dé un valor). */
    ruta: plantillas,
    /** Prefijo: el de la clase (`{clase@RequestMapping.a0}`), el del router (`{origen.a.prefix}`) o uno fijo. */
    prefijo: plantillas.optional(),
    /** Llamadas que agrupan (`*.Route|*.Group`): su primer argumento se antepone a las rutas declaradas adentro. */
    grupo: comodines.optional(),
    /** Solo con `llamada`: qué argumento nombra al handler (`{a-1}`, `{a.to}`). */
    handler: plantillas.optional(),
  })
  .strict();

const ReglaEntrada = z
  .object({
    ...comun,
    ...dondeBusca,
    tipo: z.literal("entrada"),
    entrada: z.enum(["COLA", "EVENTO", "COMANDO", "CRON"]),
    /** La cola, el evento, el comando o el nombre de la tarea. */
    nombre: plantillas,
    handler: plantillas.optional(),
    /** CRON: cuándo corre. */
    horario: plantillas.optional(),
  })
  .strict();

const ReglaDespacho = z
  .object({
    ...comun,
    tipo: z.literal("despacho"),
    llamada: comodines,
    /** El mensaje (una clase): `{a0}` toma la de `new X(...)`, la de `X(...)` o la del tipo declarado de la variable. */
    mensaje: plantillas.optional(),
    /** A dónde va: `Clase.metodo` (`{mensaje|sin_sufijo:Command}Handler.handle`). */
    destino: plantillas,
  })
  .strict();

const ReglaInyeccion = z
  .object({
    ...comun,
    tipo: z.literal("inyeccion"),
    /** Llamada que registra una clase en el contenedor (`asClass`, `container.register`). */
    registro: comodines.optional(),
    /** Con qué nombre queda registrada: por defecto, a lo que se asigna la llamada (`{asignado}`). */
    clave: plantillas.optional(),
    /** Qué clase: por defecto, el primer argumento (`{a0}`). */
    clase: plantillas.optional(),
    /** O una tabla explícita: nombre del campo o parámetro → clase. */
    mapa: z.record(z.string(), z.string()).optional(),
  })
  .strict()
  .refine((r) => r.registro || r.mapa, "inyeccion needs `registro` or `mapa`");

const ReglaAcceso = z
  .object({
    ...comun,
    tipo: z.literal("acceso"),
    llamada: comodines,
    /** La tabla: fija o plantilla (`{receptor|ultimo|sin_sufijo:Repository|snake|plural}`, `{a0}`, `{sql_tabla}`). */
    tabla: plantillas.optional(),
    /**
     * Dónde está el SQL (`["{a0}", "{a1}"]`: el primero que parezca SQL). Decide si lee o escribe (`INSERT`, `UPDATE`,
     * `DELETE`… escriben) y da `{sql_tabla}`, la tabla de su `FROM`/`INTO`/`UPDATE`/`JOIN`; sin `tabla`, es esa.
     */
    sql: plantillas.optional(),
    /** Nombres de llamada que escriben (`save|insert*|update*|delete*`); lo demás lee. */
    escribe: comodines.optional(),
    /** Si se da, solo estos nombres leen; los que no son ni `escribe` ni `lee` no son accesos. */
    lee: comodines.optional(),
  })
  .strict()
  .refine((r) => r.tabla !== undefined || r.sql !== undefined, "acceso needs `tabla` or `sql`");

const ReglaEnvoltura = z
  .object({
    ...comun,
    tipo: z.literal("envoltura"),
    /** Anotación del handler (alcance `ruta`) o de su clase (alcance `clase`) que envuelve al endpoint. */
    anotacion: comodines.optional(),
    rol: z.enum(ROLES_ENVOLTURA).optional(),
    nombre: plantillas.optional(),
    /** Quita de la envoltura las piezas con este nombre (lo que el texto tomó por middleware y no lo es). */
    quitar: comodines.optional(),
  })
  .strict()
  .refine((r) => (r.anotacion && r.rol) || r.quitar, "envoltura needs `anotacion` and `rol`, or `quitar`");

const POR_TIPO = { endpoint: ReglaEndpoint, entrada: ReglaEntrada, despacho: ReglaDespacho, inyeccion: ReglaInyeccion, acceso: ReglaAcceso, envoltura: ReglaEnvoltura } as const;
export const TIPOS_DE_REGLA = Object.keys(POR_TIPO) as Array<keyof typeof POR_TIPO>;
export const ReglaSchema = z.union([ReglaEndpoint, ReglaEntrada, ReglaDespacho, ReglaInyeccion, ReglaAcceso, ReglaEnvoltura]);
export type Regla = z.infer<typeof ReglaSchema>;
export type ReglaDe<T extends Regla["tipo"]> = Extract<Regla, { tipo: T }>;

export const PerfilSchema = z
  .object({
    version: z.literal(VERSION_PERFIL),
    /**
     * Lo que vio quien lo escribió, para saber en cada corrida si quedó viejo: el commit, las dependencias que el perfil
     * ya contempla, cuántos archivos de código había y qué fracción cubría.
     */
    estudio: z
      .object({
        commit: z.string().optional(),
        fecha: z.string().optional(),
        dependencias: z.array(z.string()).optional(),
        archivos: z.number().int().nonnegative().optional(),
        cobertura: z.number().min(0).max(1).optional(),
      })
      .strict()
      .optional(),
    capas: z.array(ReglaCapa).optional(),
    // Cada regla se valida con el esquema de su `tipo` (ver `validarPerfil`): así el error dice qué falta en esa regla.
    reglas: z.array(z.unknown()).optional(),
  })
  .strict();
export type Perfil = Omit<z.infer<typeof PerfilSchema>, "reglas"> & { reglas?: Regla[] };

/** Variables que puede usar una plantilla (las que no empiezan con estas raíces son un error del perfil). */
const RAICES = /^(a-?\d+|a\d+\.[\w.$-]+|a\.[\w$-]+|nombre|anotacion|receptor|receptor_clase|receptor_miembro|asignado|simbolo|metodo|clase|archivo|mensaje|controlador|sql_tabla|origen\.[\w.$-]+|clase@[^.]+\.[\w.$-]+)$/;

/** Errores de un perfil que el esquema no ve: ids repetidos, variables o filtros desconocidos en las plantillas. */
function erroresDePlantillas(p: Perfil): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const r of p.reglas ?? []) {
    if (ids.has(r.id)) out.push(`reglas.${r.id}: duplicated id`);
    ids.add(r.id);
    const textos: string[] = [];
    for (const v of Object.values(r)) {
      if (typeof v === "string") textos.push(v);
      else if (Array.isArray(v)) textos.push(...v.filter((x): x is string => typeof x === "string"));
    }
    if ("si" in r && r.si) textos.push(...Object.keys(r.si));
    for (const t of textos) {
      for (const { variable, filtros } of partesDePlantilla(t)) {
        if (!RAICES.test(variable)) out.push(`reglas.${r.id}: unknown variable {${variable}}`);
        for (const f of filtros) if (!NOMBRES_FILTROS.includes(f)) out.push(`reglas.${r.id}: unknown filter "${f}" in {${variable}|…}`);
      }
    }
    if ((r.tipo === "endpoint" || r.tipo === "entrada") && !r.anotacion && !r.llamada) out.push(`reglas.${r.id}: needs \`anotacion\` or \`llamada\``);
    if ((r.tipo === "endpoint" || r.tipo === "entrada") && r.anotacion && r.llamada) out.push(`reglas.${r.id}: use \`anotacion\` or \`llamada\`, not both`);
  }
  return out;
}

export interface PerfilLeido {
  /** Ruta relativa al cerebro (`profiles/repo-x.yaml`). */
  ruta: string;
  perfil: Perfil | null;
  /** Lo que no se pudo leer o no cumple el formato: el perfil no se aplica entero si hay errores. */
  errores: string[];
}

/** Valida un perfil ya parseado. */
export function validarPerfil(datos: unknown): { perfil: Perfil | null; errores: string[] } {
  const r = PerfilSchema.safeParse(datos);
  if (!r.success) return { perfil: null, errores: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  const errores: string[] = [];
  const reglas: Regla[] = [];
  (r.data.reglas ?? []).forEach((x, i) => {
    const tipo = (x as { tipo?: unknown } | null)?.tipo;
    const id = (x as { id?: unknown } | null)?.id;
    const donde = `reglas[${i}]${typeof id === "string" ? ` (${id})` : ""}`;
    const esquema = typeof tipo === "string" ? POR_TIPO[tipo as keyof typeof POR_TIPO] : undefined;
    if (!esquema) {
      errores.push(`${donde}: tipo must be one of ${TIPOS_DE_REGLA.join(", ")}`);
      return;
    }
    const rr = esquema.safeParse(x);
    if (rr.success) reglas.push(rr.data as Regla);
    else for (const is of rr.error.issues) errores.push(`${donde}.${is.path.join(".") || tipo}: ${is.message}`);
  });
  const perfil: Perfil = { ...r.data, reglas };
  errores.push(...erroresDePlantillas(perfil));
  return { perfil: errores.length ? null : perfil, errores };
}

/** Lee `<cerebro>/profiles/<repo>.yaml` (o `.yml`). `null` si el repo no tiene perfil. */
export async function leerPerfil(raizBrain: string, repo: string): Promise<PerfilLeido | null> {
  for (const ext of ["yaml", "yml"]) {
    const ruta = `${CARPETA_PERFILES}/${repo}.${ext}`;
    let texto: string;
    try {
      texto = await readFile(join(raizBrain, ruta), "utf8");
    } catch {
      continue;
    }
    let datos: unknown;
    try {
      datos = parseYaml(texto);
    } catch (e) {
      return { ruta, perfil: null, errores: [`invalid YAML: ${(e as Error).message.split("\n")[0]}`] };
    }
    return { ruta, ...validarPerfil(datos) };
  }
  return null;
}

export { ALCANCES_ENVOLTURA };

/** Valida el texto YAML de un perfil (para `flowbrain profile check`). */
export function validarPerfilTexto(texto: string): { perfil: Perfil | null; errores: string[] } {
  let datos: unknown;
  try {
    datos = parseYaml(texto);
  } catch (e) {
    return { perfil: null, errores: [`invalid YAML: ${(e as Error).message.split("\n")[0]}`] };
  }
  return validarPerfil(datos);
}
