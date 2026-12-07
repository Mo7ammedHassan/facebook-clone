import { catchError } from "../../../../utils/catch-error";
import { Request, Response } from "express";
import listPostsService from "./service";
import postStatus from "../../../../enums/post-status";

const allowedStatuses = new Set<string>(Object.values(postStatus));

const listPostsController = catchError(async (req: Request, res: Response) => {
  const groupId = Number(req.params.groupId);
  const userId = Number(req.user.id);
  const rawStatus = req.query.status;

  if (!Number.isInteger(groupId) || groupId <= 0) {
    return res.status(400).json({
      success: false,
      message: "A valid group ID is required",
    });
  }

  let status: postStatus | undefined;
  if (rawStatus !== undefined) {
    if (typeof rawStatus !== "string" || !allowedStatuses.has(rawStatus)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post status",
      });
    }
    status = rawStatus as postStatus;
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

  const posts = await listPostsService(groupId, userId, status, limit, cursor);
  const nextCursor = posts.length > 0 ? posts[posts.length - 1].id : null;

  return res.status(200).json({
    success: true,
    data: posts,
    nextCursor,
  });
});

export default listPostsController;
