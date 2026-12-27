import { axios } from "../http";

const RESET = "/user/reset";

export class AuthRepository {
  async restorePassword(mail: string): Promise<void> {
    await axios.post(RESET, { email: mail });
  }
}
