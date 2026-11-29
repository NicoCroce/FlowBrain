/**
 * Subir de un símbolo a quien lo llama sin pasar por caminos ajenos (dec. 259). Un ejecutor genérico
 * (`executeUseCase({ useCase })` → `useCase.execute()`) llama a todas las implementaciones por despacho dinámico, y a
 * él lo llaman muchos: subir desde `GetExpiringLicenses.execute` por `executeUseCase` a todos sus llamadores junta los
 * endpoints de todos los casos de uso. La invocación del ejecutor a la candidata lleva `despacho` (por qué parámetro va
 * la clase) y cada llamada al ejecutor lleva `liga` (qué clase pasa en ese parámetro, o qué parámetro propio pasa de
 * largo): con eso, por encima del ejecutor solo se sigue a los llamadores que le pasan esa clase.
 *
 * `r`: la restricción con la que se llegó a `destino` (`{ por, clase }`: sus llamadores tienen que pasarle `clase` en
 * el parámetro `por`), o null. `llamada`: la invocación de quien llama a `destino` (`despacho`: el `por` si es un
 * despacho dinámico; `liga`). `clase`: la clase de `destino` (`archivo#Clase`, sin repo). Devuelve si se sigue y con
 * qué restricción se sigue más arriba. Una llamada que no dice nada de ese parámetro se sigue (no se sabe: no se
 * descarta). JavaScript plano en `String.raw`: lo usan el motor (`quien_llama`, `impacto`, `riesgo`) y el visor.
 */
export const SUBIR_JS = String.raw`function subirPorLlamada(r, llamada, clase) {
  var sig = null;
  if (r) {
    var lg = (llamada.liga || []).filter(function (x) { return x.por === r.por; })[0];
    if (lg && lg.a && lg.a.length) {
      if (!lg.a.some(function (cad) { return cad.indexOf(r.clase) >= 0; })) return { sigue: false, r: null };
    } else if (lg && lg.de !== undefined && lg.de !== null) sig = { por: lg.de, clase: r.clase };
  }
  // Quien llama es el ejecutor y llega a destino por despacho: más arriba, solo los que le pasan esta clase.
  if (llamada.despacho !== undefined && llamada.despacho !== null && llamada.despacho !== "?" && clase) sig = { por: llamada.despacho, clase: clase };
  return { sigue: true, r: sig };
}`;

/**
 * Bajar de un símbolo a lo que llama sin pasar por caminos ajenos: desde un ejecutor genérico, por despacho, solo a
 * las candidatas que le pasó quien lo llamó (`ligas`: parámetro → cadenas de clases, o null si no se sabe). `llamada`:
 * la invocación que se sigue; `clase`: la clase del llamado. Devuelve si se sigue y con qué ligaduras se entra al llamado.
 */
export const BAJAR_JS = String.raw`function bajarPorLlamada(ligas, llamada, clase) {
  if (llamada.despacho !== undefined && llamada.despacho !== null && ligas && ligas[llamada.despacho]) {
    if (!clase || !ligas[llamada.despacho].some(function (cad) { return cad.indexOf(clase) >= 0; })) return { sigue: false, ligas: null };
  }
  var sig = null;
  (llamada.liga || []).forEach(function (l) {
    var v = l.a && l.a.length ? l.a : l.de !== undefined && l.de !== null && ligas ? ligas[l.de] : null;
    if (v) { sig = sig || {}; sig[l.por] = v; }
  });
  return { sigue: true, ligas: sig };
}`;

export interface RestriccionSubida {
  por: string;
  clase: string;
}
export interface LlamadaParaSubir {
  despacho?: string | undefined;
  liga?: Array<{ por: string; a?: string[][] | undefined; de?: string | undefined }> | undefined;
}

export const subirPorLlamada = new Function(`${SUBIR_JS}; return subirPorLlamada;`)() as (r: RestriccionSubida | null, llamada: LlamadaParaSubir, clase: string | null) => { sigue: boolean; r: RestriccionSubida | null };

/** La clase de un símbolo `repo:archivo#Clase.metodo` como la citan las ligaduras (`archivo#Clase`), o null si no es un método. */
export function claseDeClave(k: string): string | null {
  const h = k.indexOf("#"), p = k.lastIndexOf(".");
  return p > h && h > 0 ? k.slice(k.indexOf(":") + 1, p) : null;
}
/** Clave de una restricción, para no expandir dos veces lo mismo. */
export const firmaSubida = (r: RestriccionSubida | null) => (r ? `${r.por}=${r.clase}` : "");
