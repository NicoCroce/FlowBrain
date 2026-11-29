import { z } from "zod";
import { adminProcedure, protectedProcedure, publicProcedure } from "./trpc";

export const CrearPedido = z.object({ total: z.number() });

export const logged = <T>(fn: T) => fn;

export class PedidosController {
  listar = publicProcedure.query(() => []);

  crear = protectedProcedure.input(CrearPedido).mutation(logged(async () => ({ id: 1 })));

  borrar = adminProcedure.input(z.object({ id: z.number() })).mutation(async () => true);
}
