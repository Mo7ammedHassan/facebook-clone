import PostRepository, {
  PostStatus,
  PostType,
  SharePostNode,
  ShareSourcePost,
} from "../../../Repositories/post.repository";
import AppError from "../../../utils/app-error";
import canViewPost, { PostAccessData } from "../can-view-post";
import { resolveGroupPostStatus } from "../../group/posts/create-post/service";
import { CreateShareDTO } from "./types";

const postRepo = new PostRepository();

const isFromPrivateOrigin = (post: SharePostNode): boolean =>
  Boolean(
    post.isPrivate ||
    post.author.isPrivate ||
    post.author.profile?.isPrivate ||
    post.group?.isPrivate,
  );

const toPostAccessData = (post: SharePostNode): PostAccessData => ({
  id: post.id,
  userId: post.userId,
  isPrivate: post.isPrivate,
  deletedAt: post.deletedAt,
  status: post.status,
  author: {
    id: post.userId,
    isPrivate: Boolean(post.author.isPrivate || post.author.profile?.isPrivate),
  },
  group:
    post.groupId !== null && post.group
      ? { id: post.groupId, isPrivate: post.group.isPrivate }
      : null,
  parentPostId: post.parentPostId,
});

const resolveShareRoot = (source: ShareSourcePost): SharePostNode | null => {
  if (source.type !== PostType.shared) {
    if (source.parentPostId !== null || source.sharedFromPostId !== null) {
      return null;
    }
    return source;
  }

  if (
    source.parentPostId === null ||
    source.parentPostId === source.id ||
    !source.parentPost
  ) {
    return null;
  }

  const root = source.parentPost;
  if (
    root.type === PostType.shared ||
    root.parentPostId !== null ||
    root.sharedFromPostId !== null
  ) {
    return null;
  }

  if (source.sharedFromPostId !== null) {
    const sharedFrom = source.sharedFromPost;
    if (
      source.sharedFromPostId === source.id ||
      source.sharedFromPostId === root.id ||
      !sharedFrom ||
      sharedFrom.type !== PostType.shared ||
      sharedFrom.parentPostId !== root.id ||
      sharedFrom.sharedFromPostId === source.id
    ) {
      return null;
    }
  }

  return root;
};

const createShareService = async (data: CreateShareDTO) => {
  const source = await postRepo.findShareSourcePost(data.sourcePostId);
  if (!source || source.deletedAt) {
    throw new AppError("Source post not found", 404);
  }
  if (source.status !== PostStatus.approved) {
    throw new AppError("Only approved posts can be shared", 403);
  }

  const root = resolveShareRoot(source);
  if (!root) {
    throw new AppError("Invalid or broken share chain", 400);
  }

  if (root.deletedAt || root.status !== PostStatus.approved) {
    throw new AppError("Invalid or unavailable share chain", 403);
  }

  const preloadedPosts = new Map<number, PostAccessData>([
    [source.id, toPostAccessData(source)],
    [root.id, toPostAccessData(root)],
  ]);

  const canView = await canViewPost(
    data.userId,
    source.id,
    new Set(),
    preloadedPosts,
  );
  if (!canView) {
    throw new AppError("You are not allowed to view this post", 403);
  }

  if (isFromPrivateOrigin(source) || isFromPrivateOrigin(root)) {
    throw new AppError("Posts from private profiles or groups cannot be shared", 403);
  }

  const status =
    data.groupId === null
      ? PostStatus.approved
      : await resolveGroupPostStatus(data.groupId, data.userId);

  return postRepo.createShareAndIncrementRoot({
    userId: data.userId,
    groupId: data.groupId,
    status,
    parentPostId: root.id,
    sharedFromPostId: source.type === PostType.shared ? source.id : null,
    commentOnPost: data.commentOnPost,
  });
};

export default createShareService;
