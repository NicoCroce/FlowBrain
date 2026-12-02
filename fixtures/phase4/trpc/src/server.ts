import express from "express";
import * as trpcExpress from "@trpc/server/adapters/express";
import { appRouter } from "./routers/app";

const app = express();
app.use("/api/trpc", trpcExpress.createExpressMiddleware({ router: appRouter }));
app.listen(3000);
