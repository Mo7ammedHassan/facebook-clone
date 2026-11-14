import GroupRepository from "../../../../Repositories/group.repository";
import PostRepository, {
  PostStatus,
} from "../../../../Repositories/post.repository";
import GroupRole from "../../../../enums/group-role";
import AppError from "../../../../utils/app-error";
import { CreatePostDTO } from "./types";

const postRepo = new PostRepository();
const groupRepo = new GroupRepository();
const createPostService = async (data: CreatePostDTO) => {
  const member = await groupRepo.getMember(data.groupId, data.userId);
  const group = await groupRepo.getGroup(data.groupId);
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

    return postRepo.create({ ...data, status });
  }

  if (group.isPrivate || !group.canAnyOneWritePost) {
    throw new AppError("You are not allowed to post in this group", 403);
  }

  return postRepo.create({ ...data, status: PostStatus.pending });
};
export default createPostService;
