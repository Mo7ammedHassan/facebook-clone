import { Request, Response } from "express";
import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { catchError } from "../../../utils/catch-error";
import AppError from "../../../utils/app-error";
import updatePostService from "./service";

const cleanupFiles = async (files?: Express.Multer.File[]) => {
  if (files && files.length > 0) {
    await Promise.all(files.map((file) => rm(file.path, { force: true })));
  }
};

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

const parseCommentOnPost = (value: unknown): string | null | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (value === null) {
    return null;
  }

  if (typeof value !== "string") {
    throw new AppError("commentOnPost must be a string or null", 400);
  }

  const trimmed = value.trim();
  if (trimmed.length > 5000) {
    throw new AppError("commentOnPost must be at most 5000 characters", 400);
  }

  return trimmed;
};

const parseOptionalBoolean = (value: unknown): boolean | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }

  throw new AppError("isPrivate must be a boolean", 400);
};

const updatePostController = catchError(async (req: Request, res: Response) => {
  const files = req.files as Express.Multer.File[] | undefined;
  const postId = Number(req.params.postId);
  if (!Number.isInteger(postId) || postId <= 0) {
    await cleanupFiles(files);
    return res.status(400).json({
      success: false,
      message: "A valid post ID is required",
    });
  }

  const body = req.body ?? {};
  let imageIds: number[] | undefined;
  let commentOnPost: string | null | undefined;
  let isPrivate: boolean | undefined;

  try {
    imageIds = parseImageIds(body.imageIds);
    commentOnPost = parseCommentOnPost(body.commentOnPost);
    isPrivate = parseOptionalBoolean(body.isPrivate);
  } catch (error) {
    await cleanupFiles(files);
    throw error;
  }

  const newImages = files?.map((file) => ({
    publicId: `local-${Date.now()}-${randomBytes(8).toString("hex")}`,
    fileName: file.originalname,
    filePath: file.path,
  }));
  const content = typeof body.content === "string" ? body.content : undefined;

  if (
    content === undefined &&
    commentOnPost === undefined &&
    isPrivate === undefined &&
    imageIds === undefined &&
    (!newImages || newImages.length === 0)
  ) {
    return res.status(400).json({
      success: false,
      message:
        "Post content, commentOnPost, isPrivate, imageIds, or images are required",
    });
  }

  const post = await updatePostService(
    postId,
    { content, commentOnPost, isPrivate, imageIds, newImages },
    req.user.id,
  );

  return res.status(200).json({
    success: true,
    message: "Post updated successfully",
    data: post,
  });
});

export default updatePostController;
