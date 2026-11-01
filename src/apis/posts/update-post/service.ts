import PostRepository from "../../../Repositories/post.repository";
import GroupRole from "../../../enums/group-role";
import GroupRepository from "../../../Repositories/group.repository";
import AppError from "../../../utils/app-error";
import { rm } from "node:fs/promises";

const postRepo = new PostRepository();
const groupRepo = new GroupRepository();

const updatePostService = async (
  postId: number,
  data: {
    content?: string;
    imageIds?: number[];
    newImages?: {
      publicId: string;
      fileName: string;
      filePath: string;
    }[];
  },
  currentUserId: number,
) => {
  const post = await postRepo.postDetailsById({ postId });
  if (!post) {
    throw new AppError("Post not found", 404);
  }

  if (post.userId !== currentUserId) {
    const membership = post.group
      ? await groupRepo.getMember(post.group.id, currentUserId)
      : null;
    const canUpdate =
      membership?.role === GroupRole.owner ||
      membership?.role === GroupRole.admin;

    if (!canUpdate) {
      throw new AppError("You are not allowed to update this post", 403);
    }
  }

  if (data.imageIds && new Set(data.imageIds).size !== data.imageIds.length) {
    throw new AppError("Image IDs must not contain duplicates", 400);
  }
  if (data.imageIds) {
    const postImageIds = new Set(post.images.map(({ imageId }) => imageId));
    const hasForeignImage = data.imageIds.some(
      (imageId) => !postImageIds.has(imageId),
    );

    if (hasForeignImage) {
      throw new AppError(
        "One or more images do not belong to this post",
        400,
      );
    }
  }

  const { post: updatedPost, deletedImagePaths } = await postRepo.update(
    postId,
    data,
  );

  await Promise.all(
    deletedImagePaths.map((filePath) => rm(filePath, { force: true })),
  );

  return updatedPost;
};

export default updatePostService;
