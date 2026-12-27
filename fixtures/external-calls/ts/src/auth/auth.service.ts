import { AuthRepository } from "./auth.repository";

export class AuthService {
  private readonly repository = new AuthRepository();

  async restorePassword(mail: string): Promise<void> {
    await this.repository.restorePassword(mail);
  }

  async limits() {
    return { attempts: 3 };
  }

  async devices(_id: string): Promise<string[]> {
    throw new Error("Method not implemented.");
  }
}
