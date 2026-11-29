import GroupRepository from "../../../../Repositories/group.repository";
import PostRepository, {
  PostStatus,
} from "../../../../Repositories/post.repository";
import GroupRole from "../../../../enums/group-role";
import AppError from "../../../../utils/app-error";
import { CreatePostDTO } from "./types";

const postRepo = new PostRepository();
const groupRepo = new GroupRepository();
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
  const status = await resolveGroupPostStatus(data.groupId, data.userId);
  return postRepo.create({ ...data, status });
};
export default createPostService;
