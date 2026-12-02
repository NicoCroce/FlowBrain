import { Entity, Repository, DataSource } from "typeorm";
import { InjectRepository } from "@nestjs/typeorm";

@Entity("users")
export class User {
  id!: number;
  email!: string;
}

export class UsersRepo {
  constructor(
    @InjectRepository(User) private readonly repo: Repository<User>,
    private readonly ds: DataSource,
  ) {}
  find(email: string) {
    return this.repo.findOne({ where: { email }, select: { id: true } });
  }
  save(email: string) {
    return this.repo.save({ email });
  }
  conManager() {
    return this.ds.manager.update(User, { id: 1 }, { email: "x" });
  }
}
