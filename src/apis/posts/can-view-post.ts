import FriendRepository from "../../Repositories/friends.repository";
import GroupRepository from "../../Repositories/group.repository";
import PostRepository, { PostStatus } from "../../Repositories/post.repository";
import GroupRole from "../../enums/group-role";

export interface PostAccessData {
  id: number;
  userId: number;
  isPrivate: boolean;
  deletedAt: Date | null;
  status: string;
  author: {
    id: number;
    profile: {
      isPrivate: boolean;
    } | null;
  };
  group: {
    id: number;
    isPrivate: boolean;
  } | null;
  parentPostId: number | null;
}

const groupRepo = new GroupRepository();
const postRepo = new PostRepository();
const friendRepo = new FriendRepository();
const canViewPost = async (
  currentUserId: number,
  postId: number,
  visited = new Set<number>(),
  preloadedPosts?: Map<number, PostAccessData>,
): Promise<boolean> => {
  if (visited.has(postId)) return false;
  visited.add(postId);

  const post =
    preloadedPosts?.get(postId) ?? (await postRepo.findPostAccessData(postId));

  if (!post || post.deletedAt) return false;

  const isAuthor = post.userId === currentUserId;

  if (post.status !== PostStatus.approved) {
    let canReviewPost = isAuthor;

    if (!canReviewPost && post.group) {
      const member = await groupRepo.getMember(post.group.id, currentUserId);
      canReviewPost =
        member?.role === GroupRole.owner || member?.role === GroupRole.admin;
    }

    if (!canReviewPost) return false;
  } else {
    if (!isAuthor && post.isPrivate) {
      return false;
    }

    if (!isAuthor && post.author.profile?.isPrivate) {
      const areFriends = await friendRepo.areAcceptedFriends(
        currentUserId,
        post.userId,
      );

      if (!areFriends) return false;
    }

    if (post.group?.isPrivate) {
      const isMember = await groupRepo.getMember(
        post.group.id,
        currentUserId,
      );

      if (!isMember) return false;
    }
  }

  if (post.parentPostId !== null) {
    return canViewPost(currentUserId, post.parentPostId, visited, preloadedPosts);
  }

  return true;
};

export default canViewPost;
