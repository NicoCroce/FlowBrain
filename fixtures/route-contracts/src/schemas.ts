import { z } from "zod";

export const LineSchema = z.object({ sku: z.string().min(1), quantity: z.number().int().positive() });

export const CreateOrderSchema = z.object({
  email: z.string().email(),
  note: z.string().max(200).optional(),
  priority: z.enum(["low", "high"]).default("low"),
  lines: z.array(LineSchema).min(1),
});
