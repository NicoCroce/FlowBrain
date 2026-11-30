import type { Rutas } from "@api/rutas";
import { ayuda } from "@/ayuda";
import { nada } from "@/falta";

export function cliente(r: Rutas) {
  return [ayuda(r.ping), nada()];
}
