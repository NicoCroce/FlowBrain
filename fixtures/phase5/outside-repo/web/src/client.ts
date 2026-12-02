import type { Routes } from "@api/routes";
import { help } from "@/help";
import { nothing } from "@/missing";

export function client(r: Routes) {
  return [help(r.ping), nothing()];
}
