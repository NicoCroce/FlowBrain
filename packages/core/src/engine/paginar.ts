import { stringifyCompact } from "../canonical.js";
import { ConsultaError } from "./herramientas.js";

/**
 * Presupuesto por defecto de una respuesta del MCP, en tokens (≈ 4 caracteres por token). Sin él, una trazabilidad
 * de una tabla central o de un servicio pasaba de 500.000 tokens: más de lo que un cliente acepta (Claude Code corta
 * cerca de 25.000) y más de lo que un agente puede leer. Nada se oculta: lo que no entra va en las páginas siguientes,
 * y la primera dice cuántas hay y cómo pedirlas (dec. 262).
 */
export const BUDGET_MCP = 20_000;

/** Cuánto hay en cada lista y qué parte va en esta página. */
export interface ListaPaginada {
  total: number;
  /** `desde-hasta` (1 = el primero) de esta página; `null` si en esta página no queda ninguno. */
  enEstaPagina: string | null;
}

export interface Paginacion {
  pagina: number;
  paginas: number;
  /** Cuántos elementos de cada lista van por página (el mismo número para todas). */
  porPagina: number;
  budget_tokens: number;
  /** Ruta de cada lista que se reparte (`cadena`, `llamaAOtrosCerebros.llamadas`) y cuánto tiene. */
  listas: Record<string, ListaPaginada>;
  /** Cómo pedir la siguiente, si queda alguna. */
  siguiente: string | null;
  /** Presente si un solo elemento no entra en el presupuesto: la página lo trae igual, entero. */
  excede?: string;
  nota: string;
}

type Lista = { ruta: string[]; items: unknown[]; tamaños: number[] };

const esObjeto = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Las listas que se pueden repartir: las de más de un elemento que no están dentro de otra lista. */
function listasDe(v: unknown, ruta: string[] = [], out: Lista[] = []): Lista[] {
  if (Array.isArray(v)) {
    if (v.length > 1) out.push({ ruta, items: v, tamaños: v.map((x) => stringifyCompact(x).length) });
  } else if (esObjeto(v)) {
    for (const k of Object.keys(v)) listasDe(v[k], [...ruta, k], out);
  }
  return out;
}

/** Copia de `v` con cada lista repartible reemplazada por lo que devuelve `parte`. */
function conListas(v: unknown, listas: Map<string, Lista>, parte: (l: Lista) => unknown[], ruta: string[] = []): unknown {
  const clave = ruta.join("\u0000");
  const l = listas.get(clave);
  if (l && Array.isArray(v)) return parte(l);
  if (esObjeto(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, conListas(x, listas, parte, [...ruta, k])]));
  return v;
}

const caracteres = (tokens: number) => tokens * 4;

/**
 * Reparte una respuesta en páginas que entran en `budget` tokens. Si la respuesta entera entra, va tal cual. Si no,
 * cada lista (las de más de un elemento, fuera de otras listas) se corta en tramos de `porPagina` elementos, el mismo
 * número para todas, y la página `pagina` trae el tramo `pagina` de cada una; lo demás (los campos sueltos) va en
 * todas. `_paginacion` (al frente: las claves se ordenan y `_` va antes que las letras) dice cuántas páginas hay,
 * cuánto tiene cada lista y cómo pedir la siguiente. Las listas ya vienen ordenadas por importancia (lo más cercano
 * al origen primero), así que la primera página es el camino principal. `budget` null: todo junto, sin repartir.
 */
export function paginar(valor: unknown, budget: number | null | undefined, pagina = 1): unknown {
  if (!Number.isInteger(pagina) || pagina < 1) throw new ConsultaError("parametro_invalido", "pagina must be a positive integer");
  const b = budget === undefined ? BUDGET_MCP : budget;
  if (b !== null && (!Number.isInteger(b) || b < 1)) throw new ConsultaError("parametro_invalido", "budget_tokens must be a positive integer or null");
  const entero = stringifyCompact(valor).length;
  if (b === null || entero <= caracteres(b)) {
    if (pagina > 1) throw new ConsultaError("parametro_invalido", `page ${pagina} does not exist: the whole response fits in one page`);
    return valor;
  }
  const raiz = esObjeto(valor) ? valor : { resultado: valor };
  const listas = listasDe(raiz);
  if (!listas.length) {
    if (pagina > 1) throw new ConsultaError("parametro_invalido", `page ${pagina} does not exist: the response has no list to split`);
    return { ...raiz, _paginacion: { pagina: 1, paginas: 1, porPagina: 0, budget_tokens: b, listas: {}, siguiente: null, excede: `the response has ${Math.ceil(entero / 4)} tokens and nothing to split: it comes whole`, nota: "budget_tokens sets the page size" } satisfies Paginacion };
  }
  const porClave = new Map(listas.map((l) => [l.ruta.join("\u0000"), l]));
  // El tamaño sin las listas (lo que va en todas las páginas) más el de cada tramo: se mide una vez por elemento.
  // La cabecera con el peor caso de números (se mide igual que la de verdad).
  const cabecera = 600 + listas.reduce((n, l) => n + l.ruta.join(".").length + 3 * String(l.items.length).length + 40, 0);
  const base = stringifyCompact(conListas(raiz, porClave, () => [])).length + cabecera;
  const prefijos = listas.map((l) => {
    const p = [0];
    for (const t of l.tamaños) p.push(p[p.length - 1]! + t + 1);
    return p;
  });
  const maximo = Math.max(...listas.map((l) => l.items.length));
  // La página más grande con tramos de k elementos (los elementos de más adelante pueden ser más largos).
  const mayorPagina = (k: number) => {
    let mayor = 0;
    for (let d = 0; d < maximo; d += k) {
      const t = base + prefijos.reduce((s, p) => s + p[Math.min(d + k, p.length - 1)]! - p[Math.min(d, p.length - 1)]!, 0);
      if (t > mayor) mayor = t;
    }
    return mayor;
  };
  // El mayor tramo con el que todas las páginas entran (crece con k): búsqueda binaria.
  let lo = 1, hi = maximo;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (mayorPagina(mid) <= caracteres(b)) lo = mid;
    else hi = mid - 1;
  }
  const k = lo;
  const paginas = Math.ceil(maximo / k);
  if (pagina > paginas) throw new ConsultaError("parametro_invalido", `page ${pagina} does not exist: there are ${paginas} with budget_tokens ${b}`);
  const desde = (pagina - 1) * k;
  const cuerpo = conListas(raiz, porClave, (l) => l.items.slice(desde, desde + k)) as Record<string, unknown>;
  const info: Paginacion = {
    pagina,
    paginas,
    porPagina: k,
    budget_tokens: b,
    listas: Object.fromEntries(
      listas.map((l) => {
        const hasta = Math.min(l.items.length, desde + k);
        return [l.ruta.join(".") || "resultado", { total: l.items.length, enEstaPagina: desde < l.items.length ? `${desde + 1}-${hasta}` : null }];
      }),
    ),
    siguiente: pagina < paginas ? `call again with the same arguments and pagina: ${pagina + 1}` : null,
    ...(mayorPagina(1) > caracteres(b) ? { excede: "one element per list does not fit in budget_tokens: each page brings them whole; raise budget_tokens for fewer pages" } : {}),
    nota: `the response is complete across ${paginas} pages; nothing was dropped. Every list is ordered with the most relevant first (closest to the origin). budget_tokens sets the page size; budget_tokens: null returns everything at once (it can be very large)`,
  };
  return { ...cuerpo, _paginacion: info };
}
