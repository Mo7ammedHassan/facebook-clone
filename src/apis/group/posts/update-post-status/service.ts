import GroupRepository from "../../../../Repositories/group.repository";
import PostRepository, {
  PostStatus,
} from "../../../../Repositories/post.repository";
import GroupRole from "../../../../enums/group-role";
import AppError from "../../../../utils/app-error";
import { UpdateGroupPostStatusDTO } from "./types";

const groupRepo = new GroupRepository();
const postRepo = new PostRepository();

const updateGroupPostStatusService = async (data: UpdateGroupPostStatusDTO) => {
  const [group, member, post] = await Promise.all([
    groupRepo.getGroup(data.groupId),
    groupRepo.getMember(data.groupId, data.actorId),
    postRepo.findGroupPostForReview(data.postId),
  ]);

  if (!group) {
    throw new AppError("Group not found", 404);
  }

  // Enforce reviewer permissions before revealing whether the post exists in this group
  if (
    !member ||
    (member.role !== GroupRole.owner && member.role !== GroupRole.admin)
  ) {
    throw new AppError(
      "You do not have permission to review posts in this group",
      403,
    );
  }

  if (!post || post.deletedAt !== null || post.groupId !== data.groupId) {
    throw new AppError("Post not found in this group", 404);
  }

  if (post.status !== PostStatus.pending) {
    throw new AppError(`Post is already ${post.status}`, 409);
  }

  const updatedPost = await postRepo.updatePendingGroupPostStatus(data);
  if (!updatedPost) {
    throw new AppError("Post is no longer pending review", 409);
  }

  return updatedPost;
};

export default updateGroupPostStatusService;
