import { Request, Response } from "express";
import { randomBytes } from "node:crypto";
import { catchError } from "../../../utils/catch-error";
import AppError from "../../../utils/app-error";
import updatePostService from "./service";

const parseImageIds = (value: unknown): number[] | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new AppError("imageIds must be a JSON array of image IDs", 400);
  }

  let imageIds: unknown;
  try {
    imageIds = JSON.parse(value);
  } catch {
    throw new AppError("imageIds must be a valid JSON array", 400);
  }

if (
  !Array.isArray(imageIds) ||
  imageIds.some((imageId) => !Number.isInteger(imageId) || imageId <= 0)
) {
  throw new AppError("imageIds must contain valid image IDs", 400);
}

  return imageIds;
};

const updatePostController = catchError(async (req: Request, res: Response) => {
  const postId = Number(req.params.postId);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({
      success: false,
      message: "A valid post ID is required",
    });
  }

  const imageIds = parseImageIds(req.body.imageIds);
  const files = req.files as Express.Multer.File[] | undefined;
  const newImages = files?.map((file) => ({
    publicId: `local-${Date.now()}-${randomBytes(8).toString("hex")}`,
    fileName: file.originalname,
    filePath: file.path,
  }));
  const content = typeof req.body.content === "string" ? req.body.content : undefined;

  if (content === undefined && imageIds === undefined && (!newImages || newImages.length === 0)) {
    return res.status(400).json({
      success: false,
      message: "Post content, imageIds, or images are required",
    });
  }

  const post = await updatePostService(
    postId,
    { content, imageIds, newImages },
    req.user.id,
  );

  return res.status(200).json({
    success: true,
    message: "Post updated successfully",
    data: post,
  });
});

export default updatePostController;
