export class User {
  save() {
    return 1;
  }
  audit() {
    return 2;
  }
}
export class Repo {
  async find(): Promise<User> {
    return new User();
  }
  async all(): Promise<User[]> {
    return [new User()];
  }
  porId(): Map<string, User> {
    return new Map();
  }
}
