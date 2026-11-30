import { z } from "zod";
import { findNote, saveNote } from "../db";
import { publicProcedure, router } from "../trpc";

export const notesRouter = router({
  byId: publicProcedure.input(z.string()).query(({ input }) => findNote(input)),
  create: publicProcedure.input(z.string()).mutation(async ({ input }) => {
    return saveNote(input);
  }),
});
