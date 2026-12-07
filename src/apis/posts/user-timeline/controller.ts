import { Request, Response } from "express";
import { catchError } from "../../../utils/catch-error";
import getUserTimelineService from "./service";

const getUserTimelineController = catchError(
  async (req: Request, res: Response) => {
    const currentUserId = req.user.id;
    const username =
      typeof req.params.username === "string" ? req.params.username.trim() : "";

    if (!username) {
      return res.status(400).json({
        success: false,
        message: "A valid username is required",
      });
    }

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

    const posts = await getUserTimelineService({
      currentUserId,
      username,
      limit,
      cursor,
    });

    const nextCursor = posts.length > 0 ? posts[posts.length - 1].id : null;

    return res.status(200).json({
      success: true,
      results: posts.length,
      data: {
        posts,
        nextCursor,
      },
    });
  },
);

export default getUserTimelineController;
