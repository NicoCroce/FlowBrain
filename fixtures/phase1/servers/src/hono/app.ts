import { Hono } from "hono";
import { svc } from "../service";

const app = new Hono();
const api = new Hono();
api.get("/books", (c) => c.json(svc.items()));
app.route("/hono", api);
const conBase = app.basePath("/b");
conBase.get("/x", (c) => c.text(svc.health()));
export default app;
