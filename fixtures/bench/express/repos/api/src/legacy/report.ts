import { UserRepository } from "../repositories/user-repository";

// Nadie importa este archivo: es código muerto que todavía lee users.
export async function buildReport(): Promise<string> {
  const all = await new UserRepository().findAll();
  return all.map((u) => u.email).join("\n");
}
