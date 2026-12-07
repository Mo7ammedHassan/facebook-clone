import { CreatePostDTO } from "./types";
import { Request, Response } from "express";
import { rm } from "node:fs/promises";
import { catchError } from "../../../../utils/catch-error";
import createPostService from "./service";
import { randomBytes } from "node:crypto";

const cleanupFiles = async (files?: Express.Multer.File[]) => {
  if (files && files.length > 0) {
    await Promise.all(files.map((file) => rm(file.path, { force: true })));
  }
};

const createPostController = catchError(
  async (req: Request<any, any, CreatePostDTO>, res: Response) => {
    const userId = req.user.id;
    const files = req.files as Express.Multer.File[] | undefined;
    const groupId = Number(req.params.groupId);

    if (!Number.isInteger(groupId) || groupId <= 0) {
      await cleanupFiles(files);
      return res.status(400).json({
        success: false,
        message: "A valid group ID is required",
      });
    }

    const { content } = (req.body ?? {}) as unknown as Record<string, unknown>;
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

    let images;
    if (files && files.length > 0) {
      images = files.map((file, index: number) => ({
        publicId: `local-${Date.now()}-${index}-${randomBytes(8).toString("hex")}`,
        fileName: file.originalname,
        filePath: file.path,
        orderIndex: index,
      }));
    }
    const postData: CreatePostDTO = {
      userId,
      content: normalizedContent || undefined,
      groupId,
      images,
    };
    const newPost = await createPostService(postData);

    return res.status(201).json({
      success: true,
      message: "Post created successfully",
      data: newPost,
    });
  },
);

export default createPostController;
