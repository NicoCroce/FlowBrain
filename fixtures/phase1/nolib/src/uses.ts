import { Repo } from "./models";

export class Use {
  constructor(private readonly repo: Repo) {}
  async withAwait() {
    const u = await this.repo.find();
    return u.save();
  }
  async withMap() {
    (await this.repo.all()).map((u) => u.audit());
  }
  async withPromiseAll() {
    const [u] = await Promise.all([this.repo.find(), this.repo.all()]);
    u.save();
  }
  withThen() {
    this.repo.find().then((u) => u.audit());
  }
  async withForOf() {
    for (const u of await this.repo.all()) u.save();
  }
  withMapGet() {
    this.repo.porId().get("x")?.audit();
  }
}
