import knex from "knex";

const db = knex({ client: "pg" });

export function facturas(cliente: number) {
  return db("facturas").where({ cliente }).select("total");
}
export function anular(id: number) {
  return db("facturas").where("id", id).update({ estado: "anulada" });
}
