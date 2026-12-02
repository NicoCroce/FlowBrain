import { Pool } from "pg";

const pool = new Pool();

export function stock() {
  return pool.query("SELECT s.count, s.deposit FROM stock s WHERE s.product = $1", [1]);
}
export function mover() {
  return pool.query("UPDATE stock SET count = count - 1 WHERE product = $1", [1]);
}
export function register() {
  return pool.query("INSERT INTO movements (product, count) VALUES ($1, $2)", [1, 2]);
}
