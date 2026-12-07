import FriendRepository from "../../../Repositories/friends.repository";
import GroupRepository from "../../../Repositories/group.repository";
import PostRepository from "../../../Repositories/post.repository";
import UserRepository from "../../../Repositories/user.repository";
import AppError from "../../../utils/app-error";
import filterFeed from "../feed/filter-feed";
import { GetUserTimelineInput } from "./types";

const userRepo = new UserRepository();
const friendRepo = new FriendRepository();
const groupRepo = new GroupRepository();
const postRepo = new PostRepository();

const getUserTimelineService = async ({
  currentUserId,
  username,
  limit,
  cursor,
}: GetUserTimelineInput): Promise<any[]> => {
  const targetUser = await userRepo.findByUsername(username);
  if (!targetUser || targetUser.deletedAt) {
    throw new AppError("User not found", 404);
  }

  const isOwner = targetUser.id === currentUserId;
  const areFriends = isOwner
    ? false
    : await friendRepo.areAcceptedFriends(currentUserId, targetUser.id);

  if (!isOwner && targetUser.profile?.isPrivate && !areFriends) {
    throw new AppError("This profile is private", 403);
  }

  const includePrivatePosts = isOwner;

  const [posts, myGroupIds, myFriendIds] = await Promise.all([
    postRepo.userTimeline({
      targetUserId: targetUser.id,
      includePrivatePosts,
      limit,
      cursor,
    }),
    groupRepo.getMyGroupIds(currentUserId),
    friendRepo.getMyFriendsIds(currentUserId),
  ]);

  return filterFeed(posts, currentUserId, myFriendIds, myGroupIds);
};

export default getUserTimelineService;
