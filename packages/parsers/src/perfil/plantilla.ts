/**
 * Comodines y plantillas del perfil (dec. 285). Son el único «lenguaje» del perfil y no ejecutan nada:
 * - Un comodín compara un texto: `*` cualquier cosa (en rutas, sin cruzar `/`), `**` cualquier cosa (también `/`),
 *   `?` un carácter, `a|b` alternativas. `src/**\/*.ts`, `*.dispatch|*.send`, `Get*`.
 * - Una plantilla arma un texto con lo que la regla encontró: `{a0}`, `{a.prefix}`, `{nombre|sin_sufijo:Mapping|mayusculas}`.
 *   Si una variable no existe, la plantilla no da nada (`null`), salvo que un filtro `si_vacio:x` ponga un valor.
 */

const cacheRe = new Map<string, RegExp>();

/** ¿`texto` coincide con el comodín? `ruta: true` hace que `*` no cruce `/`. */
export function coincide(patron: string, texto: string, ruta = false): boolean {
  const k = `${ruta ? "r" : "n"}\u0000${patron}`;
  let re = cacheRe.get(k);
  if (!re) {
    const alts = patron.split("|").map((p) => {
      let s = "";
      for (let i = 0; i < p.length; i++) {
        const c = p[i]!;
        if (c === "*" && p[i + 1] === "*") {
          // `**/` también vale cero carpetas.
          if (p[i + 2] === "/") {
            s += "(?:.*/)?";
            i += 2;
          } else {
            s += ".*";
            i++;
          }
        } else if (c === "*") s += ruta ? "[^/]*" : ".*";
        else if (c === "?") s += ruta ? "[^/]" : ".";
        else s += c.replace(/[.+^${}()[\]\\]/g, "\\$&");
      }
      return s;
    });
    re = new RegExp(`^(?:${alts.join("|")})$`);
    cacheRe.set(k, re);
  }
  return re.test(texto);
}

/** Algún comodín de la lista coincide (una lista vacía o ausente no exige nada). */
export const coincideAlguno = (patrones: string | string[] | undefined, texto: string, ruta = false) =>
  patrones === undefined || (Array.isArray(patrones) ? patrones : [patrones]).some((p) => coincide(p, texto, ruta));

const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[-\s]+/g, "_").toLowerCase();
const palabras = (s: string) => snake(s).split("_").filter(Boolean);
/** Plural en inglés, la regla común de los ORMs (`category` → `categories`, `box` → `boxes`). */
export function plural(s: string): string {
  if (/[^aeiou]y$/i.test(s)) return s.slice(0, -1) + "ies";
  if (/(s|x|z|ch|sh)$/i.test(s)) return s + "es";
  return s + "s";
}
export function singular(s: string): string {
  if (/ies$/i.test(s)) return s.slice(0, -3) + "y";
  if (/(s|x|z|ch|sh)es$/i.test(s)) return s.slice(0, -2);
  if (/s$/i.test(s) && !/ss$/i.test(s)) return s.slice(0, -1);
  return s;
}

/** Los filtros de una plantilla, por nombre. `arg` es lo que va después de `:`. */
export const FILTROS: Record<string, (v: string, arg: string, vars: (n: string) => string | null) => string | null> = {
  mayusculas: (v) => v.toUpperCase(),
  minusculas: (v) => v.toLowerCase(),
  sin_sufijo: (v, a) => (a && v.endsWith(a) ? v.slice(0, -a.length) : v),
  sin_prefijo: (v, a) => (a && v.startsWith(a) ? v.slice(a.length) : v),
  snake: (v) => snake(v),
  kebab: (v) => snake(v).replace(/_/g, "-"),
  pascal: (v) => palabras(v).map((p) => p[0]!.toUpperCase() + p.slice(1)).join(""),
  camel: (v) => palabras(v).map((p, i) => (i ? p[0]!.toUpperCase() + p.slice(1) : p)).join(""),
  plural: (v) => plural(v),
  singular: (v) => singular(v),
  /** Último segmento de un nombre calificado (`a.b.C`, `A::B`, `A\B`, `RequestMethod.GET`). */
  ultimo: (v) => v.split(/\.|::|\\|#|\//).filter(Boolean).pop() ?? v,
  primero: (v) => v.split(/\.|::|\\|#/).filter(Boolean)[0] ?? v,
  /** El primer texto entre comillas de una lista escrita (`["POST", "PUT"]` → `POST`); si no hay comillas, el valor. */
  primero_de_lista: (v) => /["']([^"']*)["']/.exec(v)?.[1] ?? v.replace(/^[[({]\s*|\s*[\])}]$/g, ""),
  /** Saca comillas y dos puntos de un símbolo de Ruby (`:emails` → `emails`). */
  simbolo: (v) => v.replace(/^:/, "").replace(/^["']|["']$/g, ""),
  /** El método de un patrón de `net/http` de Go 1.22 (`"GET /users/{id}"` → `GET`); sin método, `null` (dec. 296). */
  metodo_de_patron: (v) => /^["'`]?([A-Z]+)\s+\//.exec(v)?.[1] ?? null,
  /** La ruta de un patrón de `net/http` (`"GET /users/{id}"` → `/users/{id}`, `"/x"` → `/x`). */
  ruta_de_patron: (v) => v.replace(/^["'`]|["'`]$/g, "").replace(/^[A-Z]+\s+/, ""),
  si_vacio: (v, a, vars) => (v ? v : a.startsWith("$") ? vars(a.slice(1)) : a),
  /** `reemplazar:A:B`: cambia `A` por `B` (`B` puede ser `$variable`). */
  reemplazar: (v, a, vars) => {
    const i = a.indexOf(":");
    if (i < 0) return v;
    const de = a.slice(0, i);
    const por = a.slice(i + 1);
    const valor = por.startsWith("$") ? vars(por.slice(1)) : por;
    return valor === null ? v : v.split(de).join(valor);
  },
};

/** Los filtros válidos, para validar el perfil. */
export const NOMBRES_FILTROS = Object.keys(FILTROS);

/** Variables y filtros que usa una plantilla (para validar). */
export function partesDePlantilla(p: string): Array<{ variable: string; filtros: string[] }> {
  return [...p.matchAll(/\{([^{}]+)\}/g)].map((m) => {
    const [variable, ...filtros] = m[1]!.split("|").map((x) => x.trim());
    return { variable: variable!, filtros: filtros.map((f) => f.split(":")[0]!) };
  });
}

/**
 * Evalúa una plantilla con las variables de una coincidencia. `null` si alguna variable falta (y ningún `si_vacio`
 * la rellena): la regla no aplica a esa coincidencia y eso se cuenta.
 */
export function evaluar(p: string, vars: (n: string) => string | null): string | null {
  let falta = false;
  const out = p.replace(/\{([^{}]+)\}/g, (_, cuerpo: string) => {
    const [variable, ...filtros] = cuerpo.split("|").map((x) => x.trim());
    let v: string | null = vars(variable!);
    for (const f of filtros) {
      const i = f.indexOf(":");
      const nombre = i < 0 ? f : f.slice(0, i);
      const arg = i < 0 ? "" : f.slice(i + 1);
      const fn = FILTROS[nombre];
      if (!fn) continue;
      if (v === null && nombre !== "si_vacio") continue;
      v = fn(v ?? "", arg, vars);
    }
    if (v === null) falta = true;
    return v ?? "";
  });
  return falta ? null : out;
}

/** La primera de varias plantillas que da un valor no vacío (o `""` si alguna da vacío y ninguna da más). */
export function primera(ps: string | string[] | undefined, vars: (n: string) => string | null): string | null {
  if (ps === undefined) return null;
  let vacio: string | null = null;
  for (const p of Array.isArray(ps) ? ps : [ps]) {
    const v = evaluar(p, vars);
    if (v) return v;
    if (v === "") vacio = "";
  }
  return vacio;
}
