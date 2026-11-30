import { Entity, Repository, DataSource } from "typeorm";
import { InjectRepository } from "@nestjs/typeorm";

@Entity("usuarios")
export class Usuario {
  id!: number;
  email!: string;
}

export class UsuariosRepo {
  constructor(
    @InjectRepository(Usuario) private readonly repo: Repository<Usuario>,
    private readonly ds: DataSource,
  ) {}
  buscar(email: string) {
    return this.repo.findOne({ where: { email }, select: { id: true } });
  }
  guardar(email: string) {
    return this.repo.save({ email });
  }
  conManager() {
    return this.ds.manager.update(Usuario, { id: 1 }, { email: "x" });
  }
}
