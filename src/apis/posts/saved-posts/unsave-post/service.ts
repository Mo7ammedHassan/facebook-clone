import SavedPostsRepository from "../../../../Repositories/saved-posts.repository";

const savedPostsRepo = new SavedPostsRepository();

/**
 * Removes a post from the current user's bookmarks idempotently.
 */
const unsavePostService = async (currentUserId: number, postId: number) => {
  await savedPostsRepo.unsave(currentUserId, postId);
};

export default unsavePostService;
