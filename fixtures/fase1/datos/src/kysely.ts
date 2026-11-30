import { Kysely } from "kysely";

declare const db: Kysely<any>;

export function pedidos(id: number) {
  return db.selectFrom("pedidos as p").select(["p.total", "p.estado"]).where("p.id", "=", id).execute();
}
export function cerrar(id: number) {
  return db.updateTable("pedidos").set({ estado: "cerrado" }).where("id", "=", id).execute();
}
