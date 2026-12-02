import Koa from "koa";
import Router from "@koa/router";
import { svc } from "../service";

const app = new Koa();
const router = new Router({ prefix: "/koa" });
router.get("/things", async (ctx) => {
  ctx.body = await svc.items();
});
app.use(router.routes());
