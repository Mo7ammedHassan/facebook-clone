import { Request, Response } from "express";
import { catchError } from "../../../../utils/catch-error";
import listSavedPostsService from "./service";

const listSavedPostsController = catchError(
  async (req: Request, res: Response) => {
    let limit = 10;
    if (req.query.limit !== undefined) {
      const rawLimit = req.query.limit;
      if (typeof rawLimit !== "string" || rawLimit.trim() === "") {
        return res.status(400).json({
          success: false,
          message: "Limit must be an integer between 1 and 50",
        });
      }
      limit = Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        return res.status(400).json({
          success: false,
          message: "Limit must be an integer between 1 and 50",
        });
      }
    }

    let cursor: number | undefined;
    if (req.query.cursor !== undefined) {
      const rawCursor = req.query.cursor;
      if (typeof rawCursor !== "string" || rawCursor.trim() === "") {
        return res.status(400).json({
          success: false,
          message: "A valid cursor is required",
        });
      }
      cursor = Number(rawCursor);
      if (!Number.isInteger(cursor) || cursor <= 0) {
        return res.status(400).json({
          success: false,
          message: "A valid cursor is required",
        });
      }
    }

    const { savedPosts, nextCursor, hasMore } = await listSavedPostsService({
      currentUserId: req.user.id,
      limit,
      cursor,
    });

    return res.status(200).json({
      success: true,
      results: savedPosts.length,
      data: {
        savedPosts,
        nextCursor,
        hasMore,
      },
    });
  },
);

export default listSavedPostsController;
