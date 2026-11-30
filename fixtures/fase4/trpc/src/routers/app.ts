import { publicProcedure, router } from "../trpc";
import { notesRouter } from "./notes";

export const appRouter = router({
  notes: notesRouter,
  admin: router({
    stats: publicProcedure.query(() => ({ total: 0 })),
  }),
});
