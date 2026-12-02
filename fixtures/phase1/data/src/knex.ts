import knex from "knex";

const db = knex({ client: "pg" });

export function invoices(client: number) {
  return db("invoices").where({ client }).select("total");
}
export function cancel(id: number) {
  return db("invoices").where("id", id).update({ status: "voided" });
}
