import { CreatePostDTO } from "./types";
import { Request, Response } from "express";
import { rm } from "node:fs/promises";
import { catchError } from "../../../utils/catch-error";
import createPostService from "./service";
import { randomBytes } from "node:crypto";

const cleanupFiles = async (files?: Express.Multer.File[]) => {
  if (files && files.length > 0) {
    await Promise.all(files.map((file) => rm(file.path, { force: true })));
  }
};

const parseOptionalBoolean = (value: unknown): boolean | undefined | null => {
  if (value === undefined || value === "") {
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

const createPostController = catchError(
  async (req: Request<{}, {}, CreatePostDTO>, res: Response) => {
    const userId = req.user.id;
    const body = (req.body ?? {}) as unknown as Record<string, unknown>;
    const { content, groupId, isPrivate } = body;
    const files = req.files as Express.Multer.File[] | undefined;

    if (content !== undefined && typeof content !== "string") {
      await cleanupFiles(files);
      return res.status(400).json({
        success: false,
        message: "Content must be a string",
      });
    }

    const normalizedContent = typeof content === "string" ? content.trim() : "";
    if (!normalizedContent && (!files || files.length === 0)) {
      return res.status(400).json({
        success: false,
        message: "Post content or at least one image is required",
      });
    }

    let parsedGroupId: number | null = null;
    if (groupId !== undefined && groupId !== null && String(groupId).trim() !== "") {
      parsedGroupId = Number(groupId);
      if (!Number.isInteger(parsedGroupId) || parsedGroupId <= 0) {
        await cleanupFiles(files);
        return res.status(400).json({
          success: false,
          message: "A valid group ID is required",
        });
      }
    }

    const parsedIsPrivate = parseOptionalBoolean(isPrivate);
    if (parsedIsPrivate === null) {
      await cleanupFiles(files);
      return res.status(400).json({
        success: false,
        message: "isPrivate must be a boolean",
      });
    }

    let images;
    if (files && files.length > 0) {
      images = files.map((file, index: number) => ({
        publicId: `local-${Date.now()}-${randomBytes(8).toString("hex")}`,
        fileName: file.originalname,
        filePath: file.path,
        orderIndex: index,
      }));
    }
    const postData: CreatePostDTO = {
      userId,
      content: normalizedContent || undefined,
      groupId: parsedGroupId,
      isPrivate: parsedIsPrivate,
      images,
    };
    const newPost = await createPostService(postData);

    res.status(201).json({
      success: true,
      message: "Post created successfully",
      data: newPost,
    });
  },
);

export default createPostController;
