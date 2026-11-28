export async function main(): Promise<void> {
  const { default: express } = await import("express");
  const { router } = await import("./routes/checkout.js");
  const productos = await import("./routes/productos.js");
  const app = express();
  app.use(router);
  app.use(productos.router);
  app.listen(3001);
}
