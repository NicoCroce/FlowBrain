import { initTRPC, TRPCError } from "@trpc/server";

const t = initTRPC.create();

const isAdmin = t.middleware(({ next }) => next());

export const publicProcedure = t.procedure;
export const protectedProcedure = t.procedure.use(async function isAuthed(opts) {
  if (!opts.ctx) throw new TRPCError({ code: "UNAUTHORIZED" });
  return opts.next();
});
export const adminProcedure = protectedProcedure.use(isAdmin);
export const router = t.router;
