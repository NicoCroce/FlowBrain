import { Kysely } from "kysely";

declare const db: Kysely<any>;

export function orders(id: number) {
  return db.selectFrom("orders as p").select(["p.total", "p.status"]).where("p.id", "=", id).execute();
}
export function close(id: number) {
  return db.updateTable("orders").set({ status: "closed" }).where("id", "=", id).execute();
}
