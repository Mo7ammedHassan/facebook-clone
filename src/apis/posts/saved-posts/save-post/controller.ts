import { Request, Response } from "express";
import { catchError } from "../../../../utils/catch-error";
import savePostService from "./service";

const savePostController = catchError(async (req: Request, res: Response) => {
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

  const result = await savePostService({
    currentUserId: req.user.id,
    postId,
  });

  return res.status(result.created ? 201 : 200).json({
    success: true,
    message: result.created ? "Post saved successfully" : "Post already saved",
    data: {
      savedId: result.savedId,
      postId: result.postId,
      savedAt: result.savedAt,
    },
  });
});

export default savePostController;
