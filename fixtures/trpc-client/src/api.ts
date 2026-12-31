import { createTRPCReact, httpBatchLink } from "@trpc/react-query";
import type { AppRouter } from "../../server/src/router";
import { SERVER } from "./config";

export const trpc = createTRPCReact<AppRouter>();
export const client = trpc.createClient({ links: [httpBatchLink({ url: SERVER + "/api" })] });

export const _orders = createTRPCReact<AppRouter>();
export const Orders = _orders.orders;
