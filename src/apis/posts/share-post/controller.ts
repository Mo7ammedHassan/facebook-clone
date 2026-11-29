import { Request, Response } from "express";
import { catchError } from "../../../utils/catch-error";
import createShareService from "./service";

const createShareController = catchError(async (req: Request, res: Response) => {
  const sourcePostId = Number(req.params.sourcePostId);
  if (!Number.isInteger(sourcePostId) || sourcePostId <= 0) {
    return res.status(400).json({ success: false, message: "A valid source post id is required" });
  }

  const { groupId = null, commentOnPost } = req.body ?? {};
  const share = await createShareService({
    sourcePostId,
    userId: req.user.id,
    groupId,
    commentOnPost: commentOnPost ?? undefined,
  });

  return res.status(201).json({
    success: true,
    message: "Post shared successfully",
    data: share,
  });
});

export default createShareController;
