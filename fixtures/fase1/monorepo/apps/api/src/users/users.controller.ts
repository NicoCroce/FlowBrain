import { UsersService } from "@app/users/users.service";
import { helperCompartido } from "@acme/shared";
import { hoy } from "@acme/shared/fechas";
import { nada } from "./no-existe";

export class UsersController {
  private readonly svc = new UsersService();
  ver(id: string) {
    helperCompartido(id);
    nada();
    return { usuario: this.svc.buscar(id), fecha: hoy() };
  }
}
