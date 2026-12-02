import { DataSource } from "typeorm";

export abstract class AuditedRepository {
  constructor(protected readonly dataSource: DataSource) {}

  async touch(entityId: number, action: string): Promise<void> {
    await this.dataSource.query("INSERT INTO activity_log (entity_id, action) VALUES ($1, $2)", [entityId, action]);
  }

  async archive(entityId: number): Promise<void> {
    await this.dataSource.query("UPDATE activity_log SET archived = true WHERE entity_id = $1", [entityId]);
  }
}
