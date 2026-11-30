import { Pool } from "pg";

const pool = new Pool();

export function stock() {
  return pool.query("SELECT s.cantidad, s.deposito FROM stock s WHERE s.producto = $1", [1]);
}
export function mover() {
  return pool.query("UPDATE stock SET cantidad = cantidad - 1 WHERE producto = $1", [1]);
}
export function registrar() {
  return pool.query("INSERT INTO movimientos (producto, cantidad) VALUES ($1, $2)", [1, 2]);
}
