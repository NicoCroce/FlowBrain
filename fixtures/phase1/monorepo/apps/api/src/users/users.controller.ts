import { UsersService } from "@app/users/users.service";
import { helperShared } from "@acme/shared";
import { hoy } from "@acme/shared/dates";
import { nothing } from "./no-exists";

export class UsersController {
  private readonly svc = new UsersService();
  ver(id: string) {
    helperShared(id);
    nothing();
    return { user: this.svc.find(id), date: hoy() };
  }
}
