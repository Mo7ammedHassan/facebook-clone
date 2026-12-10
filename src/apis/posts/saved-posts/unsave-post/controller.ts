import { Request, Response } from "express";
import { catchError } from "../../../../utils/catch-error";
import unsavePostService from "./service";

const unsavePostController = catchError(async (req: Request, res: Response) => {
  const rawPostId = req.params.postId;
  const postId =
    typeof rawPostId === "string" && rawPostId.trim() !== ""
      ? Number(rawPostId)
      : NaN;

  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({
      success: false,
      message: "A valid post ID is required",
    });
  }

  await unsavePostService(req.user.id, postId);

  return res.status(200).json({
    success: true,
    message: "Post unsaved successfully",
  });
});

export default unsavePostController;
