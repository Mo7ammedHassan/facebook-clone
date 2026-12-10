import PostRepository, { PostStatus } from "../../../../Repositories/post.repository";
import SavedPostsRepository from "../../../../Repositories/saved-posts.repository";
import AppError from "../../../../utils/app-error";
import canViewPost, { PostAccessData } from "../../can-view-post";
import { SavePostInput, SavePostResult } from "./types";

const postRepo = new PostRepository();
const savedPostsRepo = new SavedPostsRepository();

/**
 * Saves an approved, visible post to the current user's bookmarks idempotently.
 */
const savePostService = async ({
  currentUserId,
  postId,
}: SavePostInput): Promise<SavePostResult> => {
  const post = await postRepo.findPostAccessData(postId);

  if (!post || post.deletedAt) {
    throw new AppError("Post not found or deleted", 404);
  }

  if (post.status !== PostStatus.approved) {
    throw new AppError("Only approved posts can be saved", 403);
  }

  const preloadedPosts = new Map<number, PostAccessData>([[post.id, post]]);
  const allowed = await canViewPost(
    currentUserId,
    post.id,
    new Set(),
    preloadedPosts,
  );

  if (!allowed) {
    throw new AppError("You are not allowed to save this post", 403);
  }

  const { savedPost, created } = await savedPostsRepo.save(
    currentUserId,
    postId,
  );

  return {
    savedId: savedPost.id,
    postId: savedPost.postId,
    savedAt: savedPost.createdAt,
    created,
  };
};

export default savePostService;
