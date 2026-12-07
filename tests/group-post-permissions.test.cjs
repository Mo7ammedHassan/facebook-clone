require("ts-node/register");

const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");

const prisma = {
  post: { findMany: async () => [] },
  membersOfGroup: { findMany: async () => [] },
};
const prismaModule = require.resolve("../src/config/prisma-client.config");
require.cache[prismaModule] = { exports: { __esModule: true, default: prisma } };

const GroupRepository = require("../src/Repositories/group.repository").default;
const PostRepositoryModule = require("../src/Repositories/post.repository");
const PostRepository = PostRepositoryModule.default;
const { PostStatus } = PostRepositoryModule;
const GroupRole = require("../src/enums/group-role").default;
const postStatus = require("../src/enums/post-status").default;
const AppError = require("../src/utils/app-error").default;
const listPostsService = require("../src/apis/group/posts/list-posts/service").default;
const createGroupPostService = require("../src/apis/group/posts/create-post/service").default;
const getPostByIdService = require("../src/apis/posts/get-post-by-Id/service").default;
const filterFeed = require("../src/apis/posts/feed/filter-feed").default;
const FriendRepository = require("../src/Repositories/friends.repository").default;

const groupMethods = {
  getMember: GroupRepository.prototype.getMember,
  getGroup: GroupRepository.prototype.getGroup,
  listPosts: GroupRepository.prototype.listPosts,
};
const postMethods = {
  create: PostRepository.prototype.create,
  postDetailsById: PostRepository.prototype.postDetailsById,
  findPostAccessData: PostRepository.prototype.findPostAccessData,
};
const friendMethods = {
  areAcceptedFriends: FriendRepository.prototype.areAcceptedFriends,
};

afterEach(() => {
  Object.assign(GroupRepository.prototype, groupMethods);
  Object.assign(PostRepository.prototype, postMethods);
  Object.assign(FriendRepository.prototype, friendMethods);
});

const group = (overrides = {}) => ({
  id: 10, isPrivate: false, canAnyOneWritePost: true, ...overrides,
});
const configureList = (member, currentGroup = group()) => {
  GroupRepository.prototype.getMember = async () => member;
  GroupRepository.prototype.getGroup = async () => currentGroup;
  GroupRepository.prototype.listPosts = async (_groupId, status) => [status];
};

test("owners and admins can list pending and rejected posts", async () => {
  configureList({ role: GroupRole.owner });
  assert.deepEqual(await listPostsService(1, 10, postStatus.pending), [postStatus.pending]);
  configureList({ role: GroupRole.admin });
  assert.deepEqual(await listPostsService(2, 10, postStatus.rejected), [postStatus.rejected]);
});

test("members and public-group non-members cannot list review posts", async () => {
  configureList({ role: GroupRole.member });
  await assert.rejects(listPostsService(3, 10, postStatus.pending), (error) => error instanceof AppError && error.statusCode === 403);
  configureList(null);
  await assert.rejects(listPostsService(4, 10, postStatus.rejected), (error) => error instanceof AppError && error.statusCode === 403);
});

test("private-group non-members cannot list posts", async () => {
  configureList(null, group({ isPrivate: true }));
  await assert.rejects(listPostsService(4, 10, postStatus.approved), (error) => error instanceof AppError && error.statusCode === 403);
});

test("group listing excludes soft-deleted posts", async () => {
  const originalFindMany = prisma.post.findMany;
  let query;
  prisma.post.findMany = async (args) => { query = args; return []; };
  try {
    await new GroupRepository().listPosts(10, postStatus.approved);
    assert.equal(query.where.deletedAt, null);
    assert.equal(query.where.status, postStatus.approved);
  } finally { prisma.post.findMany = originalFindMany; }
});

test("getMyGroupIds only queries active memberships", async () => {
  const originalFindMany = prisma.membersOfGroup.findMany;
  let query;
  prisma.membersOfGroup.findMany = async (args) => {
    query = args;
    return [{ groupId: 10 }];
  };
  try {
    assert.deepEqual(await new GroupRepository().getMyGroupIds(1), [10]);
    assert.equal(query.where.userId, 1);
    assert.equal(query.where.leavedAt, null);
  } finally { prisma.membersOfGroup.findMany = originalFindMany; }
});

const configureCreate = (member, currentGroup) => {
  GroupRepository.prototype.getMember = async () => member;
  GroupRepository.prototype.getGroup = async () => currentGroup;
  PostRepository.prototype.create = async (data) => data;
};

test("owners and admins create approved posts", async () => {
  configureCreate({ role: GroupRole.owner }, group({ canAnyOneWritePost: false }));
  assert.equal((await createGroupPostService({ userId: 1, groupId: 10 })).status, PostStatus.approved);
  configureCreate({ role: GroupRole.admin }, group({ canAnyOneWritePost: false }));
  assert.equal((await createGroupPostService({ userId: 2, groupId: 10 })).status, PostStatus.approved);
});

test("members follow canAnyOneWritePost", async () => {
  configureCreate({ role: GroupRole.member }, group({ canAnyOneWritePost: false }));
  assert.equal((await createGroupPostService({ userId: 3, groupId: 10 })).status, PostStatus.pending);
  configureCreate({ role: GroupRole.member }, group({ canAnyOneWritePost: true }));
  assert.equal((await createGroupPostService({ userId: 3, groupId: 10 })).status, PostStatus.approved);
});

test("public-group non-members can only submit pending posts when writing is enabled", async () => {
  configureCreate(null, group({ canAnyOneWritePost: true }));
  assert.equal((await createGroupPostService({ userId: 4, groupId: 10 })).status, PostStatus.pending);
  configureCreate(null, group({ canAnyOneWritePost: false }));
  await assert.rejects(createGroupPostService({ userId: 4, groupId: 10 }), /not allowed/);
});

test("private-group non-members cannot create posts", async () => {
  configureCreate(null, group({ isPrivate: true, canAnyOneWritePost: true }));
  await assert.rejects(createGroupPostService({ userId: 4, groupId: 10 }), /not allowed/);
});

test("feed queries request only approved, non-deleted posts", async () => {
  const originalFindMany = prisma.post.findMany;
  let query;
  prisma.post.findMany = async (args) => { query = args; return []; };
  try {
    await new PostRepository().feed({ currentUserId: 1, myGroupIds: [], myFriendIds: [], limit: 10 });
    assert.equal(query.where.status, PostStatus.approved);
    assert.equal(query.where.deletedAt, null);
  } finally { prisma.post.findMany = originalFindMany; }
});

const share = (parentPost) => ({
  type: "shared",
  parentPostId: parentPost?.id ?? 2,
  parentPost,
});
const publicParent = (overrides = {}) => ({
  id: 2,
  deletedAt: null,
  isPrivate: false,
  userId: 2,
  groupId: null,
  group: null,
  ...overrides,
});

test("feed excludes shares with missing or soft-deleted parents", () => {
  assert.deepEqual(filterFeed([share(null)], 1, [], []), []);
  assert.deepEqual(filterFeed([share(publicParent({ deletedAt: new Date() }))], 1, [], []), []);
});

test("feed keeps public shares and preserves private-source restrictions", () => {
  assert.deepEqual(filterFeed([share(publicParent())], 1, [], []), [share(publicParent())]);

  const privateGroupShare = share(publicParent({ groupId: 10, group: { isPrivate: true } }));
  assert.deepEqual(filterFeed([privateGroupShare], 1, [], []), []);
  assert.deepEqual(filterFeed([privateGroupShare], 1, [], [10]), [privateGroupShare]);

  const privateAuthorShare = share(publicParent({ isPrivate: true }));
  assert.deepEqual(filterFeed([privateAuthorShare], 1, [], []), []);
  assert.deepEqual(filterFeed([privateAuthorShare], 1, [2], []), []);
  assert.deepEqual(filterFeed([privateAuthorShare], 2, [], []), [privateAuthorShare]);
});

test("direct GET only permits review posts to authors and group reviewers", async () => {
  const pendingPost = {
    id: 50, userId: 1, isPrivate: false, deletedAt: null, status: PostStatus.pending,
    author: { id: 1, profile: { isPrivate: false } }, group: { id: 10, isPrivate: false }, parentPostId: null,
  };
  PostRepository.prototype.postDetailsById = async () => ({ id: 50, deletedAt: null });
  PostRepository.prototype.findPostAccessData = async () => pendingPost;
  GroupRepository.prototype.getMember = async () => null;
  await assert.rejects(getPostByIdService(2, 50), /can't view/);
  assert.equal((await getPostByIdService(1, 50)).id, 50);
  GroupRepository.prototype.getMember = async () => ({ role: GroupRole.admin });
  assert.equal((await getPostByIdService(3, 50)).id, 50);
});

test("authorized reviewers still need access to a pending post's parent", async () => {
  const child = {
    id: 50, userId: 1, isPrivate: false, deletedAt: null, status: PostStatus.pending,
    author: { id: 1, profile: { isPrivate: false } }, group: { id: 10, isPrivate: false }, parentPostId: 51,
  };
  const parent = {
    id: 51, userId: 2, isPrivate: false, deletedAt: null, status: PostStatus.approved,
    author: { id: 2, profile: { isPrivate: false } }, group: { id: 20, isPrivate: true }, parentPostId: null,
  };
  PostRepository.prototype.postDetailsById = async ({ postId }) => ({ id: postId, deletedAt: null });
  PostRepository.prototype.findPostAccessData = async (postId) => postId === 50 ? child : parent;
  GroupRepository.prototype.getMember = async (groupId) => groupId === 10 ? { role: GroupRole.admin } : null;

  await assert.rejects(getPostByIdService(3, 50), /can't view/);

  GroupRepository.prototype.getMember = async () => ({ role: GroupRole.admin });
  assert.equal((await getPostByIdService(3, 50)).id, 50);
});

test("rejected Direct GET permits only authors and group reviewers", async () => {
  const rejectedPost = {
    id: 60, userId: 1, isPrivate: false, deletedAt: null, status: PostStatus.rejected,
    author: { id: 1, profile: { isPrivate: false } }, group: { id: 10, isPrivate: false }, parentPostId: null,
  };
  PostRepository.prototype.postDetailsById = async () => ({ id: 60, deletedAt: null });
  PostRepository.prototype.findPostAccessData = async () => rejectedPost;
  GroupRepository.prototype.getMember = async () => null;
  await assert.rejects(getPostByIdService(2, 60), /can't view/);
  assert.equal((await getPostByIdService(1, 60)).id, 60);
  GroupRepository.prototype.getMember = async () => ({ role: GroupRole.owner });
  assert.equal((await getPostByIdService(3, 60)).id, 60);
});

test("direct GET treats soft-deleted posts as unavailable", async () => {
  PostRepository.prototype.postDetailsById = async () => ({ id: 50, deletedAt: new Date() });
  await assert.rejects(getPostByIdService(1, 50), (error) => error instanceof AppError && error.statusCode === 404);
});
