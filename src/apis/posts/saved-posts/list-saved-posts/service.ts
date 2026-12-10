import FriendRepository from "../../../../Repositories/friends.repository";
import GroupRepository from "../../../../Repositories/group.repository";
import { PostType } from "../../../../Repositories/post.repository";
import SavedPostsRepository from "../../../../Repositories/saved-posts.repository";
import { ListSavedPostsInput, ListSavedPostsResult, SavedPostItem } from "./types";

const groupRepo = new GroupRepository();
const friendRepo = new FriendRepository();
const savedPostsRepo = new SavedPostsRepository();

/**
 * Lists the current user's saved posts with cursor pagination, surfacing safe placeholders for deleted posts.
 */
const listSavedPostsService = async ({
  currentUserId,
  limit,
  cursor,
}: ListSavedPostsInput): Promise<ListSavedPostsResult> => {
  const [myGroupIds, myFriendIds] = await Promise.all([
    groupRepo.getMyGroupIds(currentUserId),
    friendRepo.getMyFriendsIds(currentUserId),
  ]);

  const rows = await savedPostsRepo.listSavedPosts({
    currentUserId,
    myGroupIds,
    myFriendIds,
    limit,
    cursor,
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor =
    hasMore && pageRows.length > 0 ? pageRows[pageRows.length - 1].id : null;

  const savedPosts: SavedPostItem[] = pageRows.map((row) => {
    if (row.post.deletedAt) {
      return {
        savedId: row.id,
        savedAt: row.createdAt,
        postId: row.postId,
        isUnavailable: true,
        message: "This post has been deleted",
        post: null,
      };
    }

    if (
      row.post.type === PostType.shared &&
      (!row.post.parentPost || row.post.parentPost.deletedAt)
    ) {
      return {
        savedId: row.id,
        savedAt: row.createdAt,
        postId: row.postId,
        isUnavailable: true,
        message: "The original post has been deleted",
        post: null,
      };
    }

    return {
      savedId: row.id,
      savedAt: row.createdAt,
      postId: row.postId,
      isUnavailable: false,
      post: row.post,
    };
  });

  return {
    savedPosts,
    nextCursor,
    hasMore,
  };
};

export default listSavedPostsService;
