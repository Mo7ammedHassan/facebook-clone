import { rm } from "node:fs/promises";
import GroupRepository from "../../../../Repositories/group.repository";
import PostRepository, {
  PostStatus,
} from "../../../../Repositories/post.repository";
import GroupRole from "../../../../enums/group-role";
import AppError from "../../../../utils/app-error";
import { CreatePostDTO } from "./types";

const postRepo = new PostRepository();
const groupRepo = new GroupRepository();

const cleanupUploadedFiles = async (images?: { filePath: string }[]) => {
  if (!images || images.length === 0) return;
  await Promise.all(
    images.map((image) => rm(image.filePath, { force: true })),
  );
};

export const resolveGroupPostStatus = async (groupId: number, userId: number) => {
  const [member, group] = await Promise.all([
    groupRepo.getMember(groupId, userId),
    groupRepo.getGroup(groupId),
  ]);
  if (!group) {
    throw new AppError("Group not found", 404);
  }

  if (member) {
    const status =
      member.role === GroupRole.owner || member.role === GroupRole.admin
        ? PostStatus.approved
        : group.canAnyOneWritePost
          ? PostStatus.approved
          : PostStatus.pending;

    return status;
  }

  if (group.isPrivate || !group.canAnyOneWritePost) {
    throw new AppError("You are not allowed to post in this group", 403);
  }

  return PostStatus.pending;
};

const createPostService = async (data: CreatePostDTO) => {
  let status: PostStatus;
  try {
    status = await resolveGroupPostStatus(data.groupId, data.userId);
  } catch (error) {
    await cleanupUploadedFiles(data.images);
    throw error;
  }

  try {
    return await postRepo.create({ ...data, status });
  } catch (error) {
    await cleanupUploadedFiles(data.images);
    throw error;
  }
};
export default createPostService;
