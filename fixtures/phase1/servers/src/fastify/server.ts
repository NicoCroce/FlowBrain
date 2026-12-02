import fastify from "fastify";
import plugin from "./plugin";
import { svc } from "../service";

const app = fastify();
app.register(plugin, { prefix: "/v2" });
app.register(
  async (inst) => {
    inst.get("/ping", async () => svc.health());
  },
  { prefix: "/internal" },
);
