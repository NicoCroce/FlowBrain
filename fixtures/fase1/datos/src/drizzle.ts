import { pgTable, serial, text } from "drizzle-orm/pg-core";
import { eq } from "drizzle-orm";

export const clientes = pgTable("clientes", { id: serial("id"), nombre: text("nombre") });
declare const db: any;

export function uno(id: number) {
  return db.select({ nombre: clientes.nombre }).from(clientes).where(eq(clientes.id, id));
}
export function alta(nombre: string) {
  return db.insert(clientes).values({ nombre });
}
