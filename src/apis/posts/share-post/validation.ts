import { z } from "zod";

export const createShareSchema = z.preprocess(
  (value) => (value === undefined ? {} : value),
  z.object({
    groupId: z.number().int().positive().nullable().optional(),
    commentOnPost: z.string().trim().max(5000).nullable().optional(),
  }).strict(),
);
