import GroupRole from "../../../../enums/group-role";
import postStatus from "../../../../enums/post-status";
import GroupRepository from "../../../../Repositories/group.repository";
import AppError from "../../../../utils/app-error";

const groupRepo = new GroupRepository();

const getPostsUnapprovedService = async (
  groupId: number,
  userId: number,
  status?: postStatus,
  limit: number = 10,
  cursor?: number,
) => {
  const [member, group] = await Promise.all([
    groupRepo.getMember(groupId, userId),
    groupRepo.getGroup(groupId),
  ]);
  status = status ? status : postStatus.approved;

  if (!group) throw new AppError("Group not found", 404);

  if (status === postStatus.pending || status === postStatus.rejected) {
    if (
      !member ||
      (member.role !== GroupRole.owner && member.role !== GroupRole.admin)
    ) {
      throw new AppError(`Unauthorized to view ${status} posts`, 403);
    }
  } else if (group.isPrivate && !member) {
    throw new AppError("You are not a member of this group", 403);
  }

  return await groupRepo.listPosts(groupId, status, limit, cursor);
};

export default getPostsUnapprovedService;
