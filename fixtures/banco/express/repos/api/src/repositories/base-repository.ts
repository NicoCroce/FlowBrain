import { pool } from "../db/pool";

export abstract class BaseRepository {
  protected abstract table: string;

  async exists(id: number): Promise<boolean> {
    const r = await pool.query("SELECT 1 FROM audit_log WHERE entity_id = $1", [id]);
    return r.rowCount > 0;
  }

  async save(row: Record<string, unknown>): Promise<void> {
    await pool.query("INSERT INTO audit_log (entity_id, payload) VALUES ($1, $2)", [row.id, JSON.stringify(row)]);
  }
}
