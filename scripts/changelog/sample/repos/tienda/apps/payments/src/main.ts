export async function main(): Promise<void> {
  const { default: express } = await import("express");
  const { default: cors } = await import("cors");
  const payments = await import("./routes/payments.js");
  const webhooks = await import("./routes/webhooks.js");
  const operaciones = await import("./routes/operaciones.js");
  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(payments.router, webhooks.router, operaciones.router);
  app.listen(3002);
}
