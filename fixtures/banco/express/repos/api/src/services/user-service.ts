import type { Notifier } from "../notify/notifier";
import { UserRepository, type User } from "../repositories/user-repository";

export class UserService {
  constructor(
    private readonly users: UserRepository,
    private readonly notifier: Notifier,
  ) {}

  async get(id: number): Promise<User | null> {
    return this.users.findById(id);
  }

  // Buscar o crear: si el insert falla por duplicado, devuelve el existente.
  async register(email: string): Promise<User | null> {
    try {
      const user = await this.users.insert(email);
      await this.notifier.notify(email, "welcome");
      return user;
    } catch (err) {
      return this.users.findByEmail(email);
    }
  }

  async rename(user: User): Promise<void> {
    await this.users.save({ id: user.id, email: user.email });
  }
}
