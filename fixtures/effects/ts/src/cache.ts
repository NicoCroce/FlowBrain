import { redis } from "./redis";

export async function remind(key: string, value: string): Promise<void> {
  await redis.set(key, value);
}
