import PostRepository, { PostType } from "../../../Repositories/post.repository";
import GroupRole from "../../../enums/group-role";
import GroupRepository from "../../../Repositories/group.repository";
import AppError from "../../../utils/app-error";
import { rm } from "node:fs/promises";

const postRepo = new PostRepository();
const groupRepo = new GroupRepository();

const cleanupUploadedFiles = async (
  newImages?: { filePath: string }[],
) => {
  if (!newImages || newImages.length === 0) return;
  await Promise.all(
    newImages.map((image) => rm(image.filePath, { force: true })),
  );
};

const updatePostService = async (
  postId: number,
  data: {
    content?: string;
    commentOnPost?: string | null;
    isPrivate?: boolean;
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
  if (!post || post.deletedAt) {
    await cleanupUploadedFiles(data.newImages);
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
      await cleanupUploadedFiles(data.newImages);
      throw new AppError("You are not allowed to update this post", 403);
    }
  }

  if (data.isPrivate !== undefined && post.group !== null) {
    await cleanupUploadedFiles(data.newImages);
    throw new AppError(
      "Group posts cannot set isPrivate; privacy is controlled by the group",
      400,
    );
  }

  if (post.type === PostType.shared) {
    if (
      data.content !== undefined ||
      data.imageIds !== undefined ||
      (data.newImages && data.newImages.length > 0)
    ) {
      await cleanupUploadedFiles(data.newImages);
      throw new AppError(
        "Shared posts can only update commentOnPost or isPrivate",
        400,
      );
    }

    if (data.commentOnPost === undefined && data.isPrivate === undefined) {
      throw new AppError(
        "commentOnPost or isPrivate is required to update a shared post",
        400,
      );
    }

    if (data.isPrivate === undefined) {
      return postRepo.updateShareComment(postId, data.commentOnPost!);
    }

    return postRepo.updateSharePost(postId, {
      commentOnPost: data.commentOnPost,
      isPrivate: data.isPrivate,
    });
  }

  if (data.commentOnPost !== undefined) {
    await cleanupUploadedFiles(data.newImages);
    throw new AppError("Normal posts cannot update commentOnPost", 400);
  }

  if (data.imageIds && new Set(data.imageIds).size !== data.imageIds.length) {
    await cleanupUploadedFiles(data.newImages);
    throw new AppError("Image IDs must not contain duplicates", 400);
  }
  if (data.imageIds) {
    const postImageIds = new Set(post.images.map(({ imageId }) => imageId));
    const hasForeignImage = data.imageIds.some(
      (imageId) => !postImageIds.has(imageId),
    );

    if (hasForeignImage) {
      await cleanupUploadedFiles(data.newImages);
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
