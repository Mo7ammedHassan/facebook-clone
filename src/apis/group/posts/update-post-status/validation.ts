import { z } from "zod";
import { PostStatus } from "../../../../Repositories/post.repository";

export const updateGroupPostStatusSchema = z.preprocess(
  (value) => (value === undefined ? {} : value),
  z
    .object({
      status: z.enum([PostStatus.approved, PostStatus.rejected]),
    })
    .strict(),
);
