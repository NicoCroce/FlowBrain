import { pool } from "../db/pool";
import { BaseRepository } from "./base-repository";

export interface User {
  id: number;
  email: string;
}

export class UserRepository extends BaseRepository {
  protected table = "users";

  async findById(id: number): Promise<User | null> {
    const r = await pool.query("SELECT id, email FROM users WHERE id = $1", [id]);
    return r.rows[0] ?? null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const r = await pool.query("SELECT id, email FROM users WHERE email = $1", [email]);
    return r.rows[0] ?? null;
  }

  async insert(email: string): Promise<User> {
    const r = await pool.query("INSERT INTO users (email) VALUES ($1) RETURNING id, email", [email]);
    return r.rows[0];
  }

  // Redefine el save de la base: escribe en users, no en audit_log.
  override async save(row: Record<string, unknown>): Promise<void> {
    await pool.query("UPDATE users SET email = $1 WHERE id = $2", [row.email, row.id]);
  }

  async findAll(): Promise<User[]> {
    const r = await pool.query("SELECT id, email FROM users");
    return r.rows;
  }
}
