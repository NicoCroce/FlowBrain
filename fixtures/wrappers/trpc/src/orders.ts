import { z } from "zod";
import { adminProcedure, protectedProcedure, publicProcedure } from "./trpc";

export const CreateOrder = z.object({ total: z.number() });

export const logged = <T>(fn: T) => fn;

export class OrdersController {
  list = publicProcedure.query(() => []);

  create = protectedProcedure.input(CreateOrder).mutation(logged(async () => ({ id: 1 })));

  delete = adminProcedure.input(z.object({ id: z.number() })).mutation(async () => true);
}
