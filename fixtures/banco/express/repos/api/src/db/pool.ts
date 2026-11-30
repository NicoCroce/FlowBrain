import { Pool } from "pg";
import knex from "knex";

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
export const db = knex({ client: "pg", connection: process.env.DATABASE_URL });
