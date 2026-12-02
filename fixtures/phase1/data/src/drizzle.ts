import { pgTable, serial, text } from "drizzle-orm/pg-core";
import { eq } from "drizzle-orm";

export const clients = pgTable("clients", { id: serial("id"), name: text("name") });
declare const db: any;

export function one(id: number) {
  return db.select({ name: clients.name }).from(clients).where(eq(clients.id, id));
}
export function signup(name: string) {
  return db.insert(clients).values({ name });
}
