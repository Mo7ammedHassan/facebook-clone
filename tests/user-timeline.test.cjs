require("ts-node").register({ files: true });

const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");

const prisma = {
  user: { findUnique: async () => null },
  friends: { findFirst: async () => null, findMany: async () => [] },
  membersOfGroup: { findMany: async () => [] },
  post: { findMany: async () => [] },
};
const prismaModule = require.resolve("../src/config/prisma-client.config");
require.cache[prismaModule] = { exports: { __esModule: true, default: prisma } };

const UserRepository = require("../src/Repositories/user.repository").default;
const FriendRepository = require("../src/Repositories/friends.repository").default;
const GroupRepository = require("../src/Repositories/group.repository").default;
const PostRepository = require("../src/Repositories/post.repository").default;
const AppError = require("../src/utils/app-error").default;
const getUserTimelineService =
  require("../src/apis/posts/user-timeline/service").default;

const originalUserProto = {
  findByUsername: UserRepository.prototype.findByUsername,
};
const originalFriendProto = {
  areAcceptedFriends: FriendRepository.prototype.areAcceptedFriends,
  getMyFriendsIds: FriendRepository.prototype.getMyFriendsIds,
};
const originalGroupProto = {
  getMyGroupIds: GroupRepository.prototype.getMyGroupIds,
};
const originalPostProto = {
  userTimeline: PostRepository.prototype.userTimeline,
};

afterEach(() => {
  Object.assign(UserRepository.prototype, originalUserProto);
  Object.assign(FriendRepository.prototype, originalFriendProto);
  Object.assign(GroupRepository.prototype, originalGroupProto);
  Object.assign(PostRepository.prototype, originalPostProto);
});

const makeUser = (overrides = {}) => ({
  id: 20,
  username: "alice",
  deletedAt: null,
  profile: { isPrivate: false },
  ...overrides,
});

const makeNormalPost = (id, overrides = {}) => ({
  id,
  userId: 20,
  type: "normal",
  parentPostId: null,
  parentPost: null,
  groupId: null,
  group: null,
  isPrivate: false,
  ...overrides,
});

test("User Timeline throws 404 when target user is missing or soft-deleted", async () => {
  UserRepository.prototype.findByUsername = async () => null;
  await assert.rejects(
    getUserTimelineService({ currentUserId: 1, username: "missing", limit: 10 }),
    (err) => err instanceof AppError && err.statusCode === 404,
  );

  UserRepository.prototype.findByUsername = async () =>
    makeUser({ deletedAt: new Date() });
  await assert.rejects(
    getUserTimelineService({ currentUserId: 1, username: "alice", limit: 10 }),
    (err) => err instanceof AppError && err.statusCode === 404,
  );
});

test("User Timeline blocks non-friends from private profiles (Profile.isPrivate) with 403", async () => {
  FriendRepository.prototype.areAcceptedFriends = async () => false;

  UserRepository.prototype.findByUsername = async () =>
    makeUser({ profile: { isPrivate: true } });
  await assert.rejects(
    getUserTimelineService({ currentUserId: 1, username: "alice", limit: 10 }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );
});

test("User Timeline allows owner (includePrivatePosts: true) and accepted friends (includePrivatePosts: false) on private profiles", async () => {
  const calls = [];
  UserRepository.prototype.findByUsername = async () =>
    makeUser({ profile: { isPrivate: true } });
  GroupRepository.prototype.getMyGroupIds = async () => [];
  FriendRepository.prototype.getMyFriendsIds = async () => [20];
  PostRepository.prototype.userTimeline = async (args) => {
    calls.push(args);
    return [makeNormalPost(1, { isPrivate: args.includePrivatePosts })];
  };

  FriendRepository.prototype.areAcceptedFriends = async () => false;
  const ownerPosts = await getUserTimelineService({
    currentUserId: 20,
    username: "alice",
    limit: 10,
    cursor: 50,
  });
  assert.equal(ownerPosts.length, 1);
  assert.deepEqual(calls[0], {
    targetUserId: 20,
    includePrivatePosts: true,
    limit: 10,
    cursor: 50,
  });

  FriendRepository.prototype.areAcceptedFriends = async () => true;
  const friendPosts = await getUserTimelineService({
    currentUserId: 1,
    username: "alice",
    limit: 5,
  });
  assert.equal(friendPosts.length, 1);
  assert.deepEqual(calls[1], {
    targetUserId: 20,
    includePrivatePosts: false,
    limit: 5,
    cursor: undefined,
  });
});

test("User Timeline sets includePrivatePosts: false for both strangers and friends on public profiles", async () => {
  const calls = [];
  UserRepository.prototype.findByUsername = async () => makeUser();
  GroupRepository.prototype.getMyGroupIds = async () => [];
  FriendRepository.prototype.getMyFriendsIds = async () => [];
  PostRepository.prototype.userTimeline = async (args) => {
    calls.push(args);
    return [makeNormalPost(1)];
  };

  FriendRepository.prototype.areAcceptedFriends = async () => false;
  await getUserTimelineService({
    currentUserId: 1,
    username: "alice",
    limit: 10,
  });
  assert.equal(calls[0].includePrivatePosts, false);

  FriendRepository.prototype.areAcceptedFriends = async () => true;
  await getUserTimelineService({
    currentUserId: 1,
    username: "alice",
    limit: 10,
  });
  assert.equal(calls[1].includePrivatePosts, false);
});

test("User Timeline filters shared posts via filterFeed (deleted parent, inaccessible private group/post)", async () => {
  UserRepository.prototype.findByUsername = async () => makeUser();
  FriendRepository.prototype.areAcceptedFriends = async () => true;
  GroupRepository.prototype.getMyGroupIds = async () => [10];
  FriendRepository.prototype.getMyFriendsIds = async () => [20];

  const validShare = {
    id: 1,
    userId: 20,
    type: "shared",
    parentPostId: 100,
    parentPost: {
      id: 100,
      userId: 30,
      deletedAt: null,
      isPrivate: false,
      groupId: 10,
      group: { isPrivate: true },
    },
  };
  const deletedParentShare = {
    id: 2,
    userId: 20,
    type: "shared",
    parentPostId: 101,
    parentPost: {
      id: 101,
      userId: 30,
      deletedAt: new Date(),
      isPrivate: false,
      groupId: null,
      group: null,
    },
  };
  const inaccessiblePrivateGroupShare = {
    id: 3,
    userId: 20,
    type: "shared",
    parentPostId: 102,
    parentPost: {
      id: 102,
      userId: 30,
      deletedAt: null,
      isPrivate: false,
      groupId: 99,
      group: { isPrivate: true },
    },
  };
  const inaccessiblePrivatePostShare = {
    id: 4,
    userId: 20,
    type: "shared",
    parentPostId: 103,
    parentPost: {
      id: 103,
      userId: 40,
      deletedAt: null,
      isPrivate: true,
      groupId: null,
      group: null,
    },
  };

  PostRepository.prototype.userTimeline = async () => [
    validShare,
    deletedParentShare,
    inaccessiblePrivateGroupShare,
    inaccessiblePrivatePostShare,
  ];

  const result = await getUserTimelineService({
    currentUserId: 1,
    username: "alice",
    limit: 10,
  });

  assert.deepEqual(
    result.map((p) => p.id),
    [1],
  );
});
