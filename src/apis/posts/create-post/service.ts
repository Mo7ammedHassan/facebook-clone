import { rm } from "node:fs/promises";
import PostRepository, { PostStatus } from "../../../Repositories/post.repository";
import AppError from "../../../utils/app-error";
import { resolveGroupPostStatus } from "../../group/posts/create-post/service";
import { CreatePostDTO } from "./types";

const postRepo = new PostRepository();

const cleanupUploadedFiles = async (images?: { filePath: string }[]) => {
  if (!images || images.length === 0) return;
  await Promise.all(
    images.map((image) => rm(image.filePath, { force: true })),
  );
};

const createPostService = async (data: CreatePostDTO) => {
  let status: PostStatus = PostStatus.approved;

  if (data.groupId != null && data.isPrivate !== undefined) {
    await cleanupUploadedFiles(data.images);
    throw new AppError(
      "Group posts cannot set isPrivate; privacy is controlled by the group",
      400,
    );
  }

  if (data.groupId != null) {
    try {
      status = await resolveGroupPostStatus(data.groupId, data.userId);
    } catch (error) {
      await cleanupUploadedFiles(data.images);
      throw error;
    }
  }

  try {
    return await postRepo.create({ ...data, status });
  } catch (error) {
    await cleanupUploadedFiles(data.images);
    throw error;
  }
};

export default createPostService;
