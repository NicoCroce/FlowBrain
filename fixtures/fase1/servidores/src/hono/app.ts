import { Hono } from "hono";
import { svc } from "../servicio";

const app = new Hono();
const api = new Hono();
api.get("/libros", (c) => c.json(svc.items()));
app.route("/hono", api);
const conBase = app.basePath("/b");
conBase.get("/x", (c) => c.text(svc.salud()));
export default app;
