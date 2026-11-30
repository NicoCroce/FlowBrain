import type { FastifyInstance } from "fastify";
import { svc } from "../servicio";

export default async function plugin(app: FastifyInstance) {
  app.get("/items", async () => svc.items());
  app.route({ method: ["GET", "HEAD"], url: "/items/:id", handler: async () => svc.ver(1) });
}
