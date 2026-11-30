import { Repo } from "./modelos";

export class Uso {
  constructor(private readonly repo: Repo) {}
  async conAwait() {
    const u = await this.repo.buscar();
    return u.guardar();
  }
  async conMap() {
    (await this.repo.todos()).map((u) => u.auditar());
  }
  async conPromiseAll() {
    const [u] = await Promise.all([this.repo.buscar(), this.repo.todos()]);
    u.guardar();
  }
  conThen() {
    this.repo.buscar().then((u) => u.auditar());
  }
  async conForOf() {
    for (const u of await this.repo.todos()) u.guardar();
  }
  conMapGet() {
    this.repo.porId().get("x")?.auditar();
  }
}
