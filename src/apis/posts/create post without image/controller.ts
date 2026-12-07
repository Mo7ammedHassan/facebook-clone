import { CreatePostWithoutImageDTO } from "./types";
import { Request, Response } from "express";
import { catchError } from "../../../utils/catch-error";
import createPostWithoutImageService from "./service";

const parseOptionalBoolean = (value: unknown): boolean | undefined | null => {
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
  return null;
};

const createPostWithoutImageController = catchError(
  async (req: Request<{}, {}, CreatePostWithoutImageDTO>, res: Response) => {
    const userId = req.user.id;
    const body = (req.body ?? {}) as unknown as Record<string, unknown>;
    const { content, isPrivate } = body;

    if (typeof content !== "string" || content.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: "Content is required",
      });
    }

    const parsedIsPrivate = parseOptionalBoolean(isPrivate);
    if (parsedIsPrivate === null) {
      return res.status(400).json({
        success: false,
        message: "isPrivate must be a boolean",
      });
    }

    const postData: CreatePostWithoutImageDTO = {
      userId,
      content: content.trim(),
      isPrivate: parsedIsPrivate,
    };
    const newPost = await createPostWithoutImageService(postData);

    res.status(201).json({
      success: true,
      message: "Post created successfully",
      data: newPost,
    });
  },
);

export default createPostWithoutImageController;
