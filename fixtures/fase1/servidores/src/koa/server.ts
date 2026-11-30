import Koa from "koa";
import Router from "@koa/router";
import { svc } from "../servicio";

const app = new Koa();
const router = new Router({ prefix: "/koa" });
router.get("/cosas", async (ctx) => {
  ctx.body = await svc.items();
});
app.use(router.routes());
