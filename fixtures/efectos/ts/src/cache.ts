import { redis } from "./redis";

export async function recordar(clave: string, valor: string): Promise<void> {
  await redis.set(clave, valor);
}
