require("ts-node").register({ files: true });

const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");

const defaultSavedPostsMethods = {
  findUnique: async () => null,
  create: async (args) => ({
    id: 1,
    userId: args.data.userId,
    postId: args.data.postId,
    createdAt: new Date("2026-12-07T20:00:00.000Z"),
  }),
  deleteMany: async () => ({ count: 0 }),
  findMany: async () => [],
};

const prisma = {
  savedPosts: { ...defaultSavedPostsMethods },
  post: { findUnique: async () => null, findMany: async () => [] },
  friends: { findFirst: async () => null, findMany: async () => [] },
  membersOfGroup: { findFirst: async () => null, findMany: async () => [] },
};

const prismaModule = require.resolve("../src/config/prisma-client.config");
require.cache[prismaModule] = { exports: { __esModule: true, default: prisma } };

const PostRepositoryModule = require("../src/Repositories/post.repository");
const PostRepository = PostRepositoryModule.default;
const { PostStatus, PostType } = PostRepositoryModule;
const SavedPostsRepositoryModule = require("../src/Repositories/saved-posts.repository");
const SavedPostsRepository = SavedPostsRepositoryModule.default;
const {
  buildPostNodeVisibilityWhere,
  buildVisibleSavedPostWhere,
  buildListSavedPostsPostWhere,
} = SavedPostsRepositoryModule;
const GroupRepository = require("../src/Repositories/group.repository").default;
const FriendRepository = require("../src/Repositories/friends.repository").default;
const GroupRole = require("../src/enums/group-role").default;
const AppError = require("../src/utils/app-error").default;

const savePostService =
  require("../src/apis/posts/saved-posts/save-post/service").default;
const savePostController =
  require("../src/apis/posts/saved-posts/save-post/controller").default;
const unsavePostService =
  require("../src/apis/posts/saved-posts/unsave-post/service").default;
const unsavePostController =
  require("../src/apis/posts/saved-posts/unsave-post/controller").default;
const listSavedPostsService =
  require("../src/apis/posts/saved-posts/list-saved-posts/service").default;
const listSavedPostsController =
  require("../src/apis/posts/saved-posts/list-saved-posts/controller").default;
const postRouter = require("../src/apis/posts/post.route").default;

const originalPostProto = {
  findPostAccessData: PostRepository.prototype.findPostAccessData,
};
const originalGroupProto = {
  getMember: GroupRepository.prototype.getMember,
  getMyGroupIds: GroupRepository.prototype.getMyGroupIds,
};
const originalFriendProto = {
  areAcceptedFriends: FriendRepository.prototype.areAcceptedFriends,
  getMyFriendsIds: FriendRepository.prototype.getMyFriendsIds,
};
const originalSavedPostsProto = {
  save: SavedPostsRepository.prototype.save,
  unsave: SavedPostsRepository.prototype.unsave,
  listSavedPosts: SavedPostsRepository.prototype.listSavedPosts,
};

afterEach(() => {
  Object.assign(PostRepository.prototype, originalPostProto);
  Object.assign(GroupRepository.prototype, originalGroupProto);
  Object.assign(FriendRepository.prototype, originalFriendProto);
  Object.assign(SavedPostsRepository.prototype, originalSavedPostsProto);
  prisma.savedPosts = { ...defaultSavedPostsMethods };
});

const runController = (controller, req) =>
  new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      jsonCalls: [],
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.jsonCalls.push(payload);
        resolve(this);
        return this;
      },
    };

    controller(req, res, (err) => {
      if (err) reject(err);
      else resolve(res);
    });
  });

const makeAccessPost = (id, overrides = {}) => ({
  id,
  userId: 20,
  isPrivate: false,
  deletedAt: null,
  status: PostStatus.approved,
  author: {
    id: overrides.userId ?? 20,
    profile: { isPrivate: false },
  },
  group: null,
  parentPostId: null,
  ...overrides,
});

const assertSafeAuthorSelect = (authorInclude) => {
  assert.ok(authorInclude && typeof authorInclude === "object");
  assert.ok(authorInclude.select && typeof authorInclude.select === "object");
  assert.equal(authorInclude.select.password, undefined);
  assert.equal(authorInclude.select.email, undefined);
  assert.equal(authorInclude.select.role, undefined);
  assert.equal(authorInclude.select.isBlocked, undefined);
  assert.equal(authorInclude.select.id, true);
  assert.equal(authorInclude.select.name, true);
  assert.equal(authorInclude.select.username, true);
  assert.equal(authorInclude.select.publicId, true);
  assert.deepEqual(authorInclude.select.image, { select: { filePath: true } });
};

test("savePostService saves a visible approved post (201) and preloads target post", async () => {
  const accessCalls = [];
  const savedDate = new Date("2026-12-07T21:00:00.000Z");

  PostRepository.prototype.findPostAccessData = async (id) => {
    accessCalls.push(id);
    return makeAccessPost(id);
  };
  prisma.savedPosts.findUnique = async () => null;
  prisma.savedPosts.create = async ({ data }) => ({
    id: 55,
    userId: data.userId,
    postId: data.postId,
    createdAt: savedDate,
  });

  const result = await savePostService({ currentUserId: 1, postId: 10 });

  assert.deepEqual(accessCalls, [10]);
  assert.deepEqual(result, {
    savedId: 55,
    postId: 10,
    savedAt: savedDate,
    created: true,
  });
});

test("savePostService is idempotent when bookmark already exists and handles P2002 race", async () => {
  const savedDate = new Date("2026-12-07T21:00:00.000Z");
  PostRepository.prototype.findPostAccessData = async (id) =>
    makeAccessPost(id);

  // Case 1: already exists before create
  let createCalls = 0;
  prisma.savedPosts.findUnique = async () => ({
    id: 77,
    userId: 1,
    postId: 10,
    createdAt: savedDate,
  });
  prisma.savedPosts.create = async () => {
    createCalls++;
    return null;
  };

  const existingRes = await savePostService({ currentUserId: 1, postId: 10 });
  assert.equal(createCalls, 0);
  assert.equal(existingRes.created, false);
  assert.equal(existingRes.savedId, 77);

  // Case 2: P2002 race during concurrent create
  let findCalls = 0;
  prisma.savedPosts.findUnique = async () => {
    findCalls++;
    if (findCalls === 1) return null;
    return { id: 88, userId: 1, postId: 10, createdAt: savedDate };
  };
  prisma.savedPosts.create = async () => {
    const err = new Error("Unique constraint failed");
    err.code = "P2002";
    throw err;
  };

  const raceRes = await savePostService({ currentUserId: 1, postId: 10 });
  assert.equal(findCalls, 2);
  assert.equal(raceRes.created, false);
  assert.equal(raceRes.savedId, 88);

  // Case 3: non-P2002 error is rethrown
  prisma.savedPosts.findUnique = async () => null;
  prisma.savedPosts.create = async () => {
    const err = new Error("Connection lost");
    err.code = "P1001";
    throw err;
  };
  await assert.rejects(
    savePostService({ currentUserId: 1, postId: 10 }),
    /Connection lost/,
  );
});

test("savePostService rejects missing/soft-deleted posts with 404 and non-approved posts with 403", async () => {
  PostRepository.prototype.findPostAccessData = async () => null;
  await assert.rejects(
    savePostService({ currentUserId: 1, postId: 999 }),
    (err) => err instanceof AppError && err.statusCode === 404,
  );

  PostRepository.prototype.findPostAccessData = async (id) =>
    makeAccessPost(id, { deletedAt: new Date() });
  await assert.rejects(
    savePostService({ currentUserId: 1, postId: 10 }),
    (err) => err instanceof AppError && err.statusCode === 404,
  );

  // Even the author or group admin cannot save pending/rejected posts
  PostRepository.prototype.findPostAccessData = async (id) =>
    makeAccessPost(id, { userId: 1, status: PostStatus.pending });
  await assert.rejects(
    savePostService({ currentUserId: 1, postId: 10 }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );

  PostRepository.prototype.findPostAccessData = async (id) =>
    makeAccessPost(id, {
      userId: 2,
      group: { id: 5, isPrivate: true },
      status: PostStatus.rejected,
    });
  GroupRepository.prototype.getMember = async () => ({ role: GroupRole.admin });
  await assert.rejects(
    savePostService({ currentUserId: 1, postId: 10 }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );
});

test("savePostService enforces canViewPost privacy rules for normal and shared posts", async () => {
  // Other user's Only Me post (even if friends) -> 403
  PostRepository.prototype.findPostAccessData = async (id) =>
    makeAccessPost(id, { userId: 20, isPrivate: true });
  FriendRepository.prototype.areAcceptedFriends = async () => true;
  await assert.rejects(
    savePostService({ currentUserId: 1, postId: 10 }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );

  // Private profile non-friend -> 403
  PostRepository.prototype.findPostAccessData = async (id) =>
    makeAccessPost(id, {
      userId: 20,
      author: { id: 20, profile: { isPrivate: true } },
    });
  FriendRepository.prototype.areAcceptedFriends = async () => false;
  await assert.rejects(
    savePostService({ currentUserId: 1, postId: 10 }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );

  // Private group non-member -> 403
  PostRepository.prototype.findPostAccessData = async (id) =>
    makeAccessPost(id, {
      userId: 20,
      group: { id: 9, isPrivate: true },
    });
  GroupRepository.prototype.getMember = async () => null;
  await assert.rejects(
    savePostService({ currentUserId: 1, postId: 10 }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );

  // Shared post whose parentPost is deleted -> 403
  PostRepository.prototype.findPostAccessData = async (id) => {
    if (id === 10) return makeAccessPost(10, { parentPostId: 100 });
    if (id === 100) return makeAccessPost(100, { deletedAt: new Date() });
    return null;
  };
  await assert.rejects(
    savePostService({ currentUserId: 1, postId: 10 }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );

  // Allowed: own Only Me post, friend's private profile post, active private group post, valid shared post
  PostRepository.prototype.findPostAccessData = async (id) => {
    if (id === 1) return makeAccessPost(1, { userId: 1, isPrivate: true });
    if (id === 2) {
      return makeAccessPost(2, {
        userId: 20,
        author: { id: 20, profile: { isPrivate: true } },
      });
    }
    if (id === 3) {
      return makeAccessPost(3, {
        userId: 20,
        group: { id: 9, isPrivate: true },
      });
    }
    if (id === 4) return makeAccessPost(4, { parentPostId: 40 });
    if (id === 40) return makeAccessPost(40);
    return null;
  };
  FriendRepository.prototype.areAcceptedFriends = async () => true;
  GroupRepository.prototype.getMember = async () => ({ role: GroupRole.member });

  for (const postId of [1, 2, 3, 4]) {
    const saved = await savePostService({ currentUserId: 1, postId });
    assert.equal(saved.postId, postId);
    assert.equal(saved.created, true);
  }
});

test("savePostController returns 201 on create, 200 on idempotent save, and 400 on invalid postId", async () => {
  for (const invalid of ["abc", "0", "-5", "1.5", "", "   "]) {
    const res = await runController(savePostController, {
      params: { postId: invalid },
      user: { id: 1 },
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonCalls[0].success, false);
  }

  const savedAt = new Date("2026-12-07T22:00:00.000Z");
  PostRepository.prototype.findPostAccessData = async (id) => makeAccessPost(id);
  prisma.savedPosts.findUnique = async () => null;
  prisma.savedPosts.create = async () => ({
    id: 11,
    userId: 1,
    postId: 10,
    createdAt: savedAt,
  });

  const createdRes = await runController(savePostController, {
    params: { postId: "10" },
    user: { id: 1 },
  });
  assert.equal(createdRes.statusCode, 201);
  assert.deepEqual(createdRes.jsonCalls[0], {
    success: true,
    message: "Post saved successfully",
    data: { savedId: 11, postId: 10, savedAt },
  });

  prisma.savedPosts.findUnique = async () => ({
    id: 11,
    userId: 1,
    postId: 10,
    createdAt: savedAt,
  });
  const existingRes = await runController(savePostController, {
    params: { postId: "10" },
    user: { id: 1 },
  });
  assert.equal(existingRes.statusCode, 200);
  assert.equal(existingRes.jsonCalls[0].message, "Post already saved");
});

test("unsavePostService and unsavePostController are idempotent and validate postId", async () => {
  const deleteCalls = [];
  prisma.savedPosts.deleteMany = async (args) => {
    deleteCalls.push(args);
    return { count: deleteCalls.length === 1 ? 1 : 0 };
  };

  await unsavePostService(1, 10);
  await unsavePostService(1, 10);

  assert.deepEqual(deleteCalls, [
    { where: { userId: 1, postId: 10 } },
    { where: { userId: 1, postId: 10 } },
  ]);

  const invalidRes = await runController(unsavePostController, {
    params: { postId: "not-a-number" },
    user: { id: 1 },
  });
  assert.equal(invalidRes.statusCode, 400);

  const validRes = await runController(unsavePostController, {
    params: { postId: "10" },
    user: { id: 1 },
  });
  assert.equal(validRes.statusCode, 200);
  assert.deepEqual(validRes.jsonCalls[0], {
    success: true,
    message: "Post unsaved successfully",
  });
});

test("SavedPostsRepository.listSavedPosts builds SQL push-down visibility filter, safe author selects, and limit + 1 query", async () => {
  let capturedArgs;
  prisma.savedPosts.findMany = async (args) => {
    capturedArgs = args;
    return [];
  };

  const repo = new SavedPostsRepository();
  await repo.listSavedPosts({
    currentUserId: 1,
    myGroupIds: [10, 11],
    myFriendIds: [20],
    limit: 10,
    cursor: 50,
  });

  assert.equal(capturedArgs.take, 11);
  assert.equal(capturedArgs.skip, 1);
  assert.deepEqual(capturedArgs.cursor, { id: 50 });
  assert.deepEqual(capturedArgs.orderBy, [
    { createdAt: "desc" },
    { id: "desc" },
  ]);
  assert.equal(capturedArgs.where.userId, 1);

  const expectedNodeWhere = buildPostNodeVisibilityWhere(1, [20], [10, 11]);
  assert.deepEqual(
    capturedArgs.where.post.is,
    buildListSavedPostsPostWhere(1, [20], [10, 11]),
  );
  assert.equal(expectedNodeWhere.deletedAt, null);
  assert.equal(expectedNodeWhere.status, PostStatus.approved);

  // Branch 0: visible posts (normal & shared with visible root)
  const visibleBranch = capturedArgs.where.post.is.OR[0];
  assert.deepEqual(
    visibleBranch,
    buildVisibleSavedPostWhere(1, [20], [10, 11]),
  );
  assert.deepEqual(visibleBranch.AND[0], expectedNodeWhere);
  const sharedBranch = visibleBranch.AND[1].OR[1];
  assert.equal(sharedBranch.type, PostType.shared);
  assert.deepEqual(sharedBranch.parentPost.is, expectedNodeWhere);

  // Branch 1: deleted saved posts; Branch 2: visible shared posts with deleted parentPost
  assert.deepEqual(capturedArgs.where.post.is.OR[1], {
    deletedAt: { not: null },
  });
  assert.deepEqual(capturedArgs.where.post.is.OR[2].AND[0], expectedNodeWhere);

  // No sensitive user fields projected
  assertSafeAuthorSelect(capturedArgs.include.post.include.author);
  assertSafeAuthorSelect(
    capturedArgs.include.post.include.parentPost.include.author,
  );
  assertSafeAuthorSelect(
    capturedArgs.include.post.include.sharedFromPost.select.author,
  );
});

test("listSavedPostsService handles pagination boundaries (hasMore, nextCursor) and unavailable placeholders", async () => {
  GroupRepository.prototype.getMyGroupIds = async () => [10];
  FriendRepository.prototype.getMyFriendsIds = async () => [20];

  const makeRow = (id, postOverrides = {}) => ({
    id,
    userId: 1,
    postId: id * 10,
    createdAt: new Date(Date.UTC(2026, 11, 7, 10, id, 0)),
    post: {
      id: id * 10,
      type: PostType.normal,
      deletedAt: null,
      parentPost: null,
      content: `post-${id}`,
      ...postOverrides,
    },
  });

  // 3 rows returned for limit=2 -> hasMore: true, nextCursor: id of 2nd item
  prisma.savedPosts.findMany = async () => [
    makeRow(30),
    makeRow(20),
    makeRow(10),
  ];
  const page1 = await listSavedPostsService({
    currentUserId: 1,
    limit: 2,
  });
  assert.equal(page1.hasMore, true);
  assert.equal(page1.nextCursor, 20);
  assert.equal(page1.savedPosts.length, 2);
  assert.deepEqual(page1.savedPosts[0], {
    savedId: 30,
    savedAt: new Date(Date.UTC(2026, 11, 7, 10, 30, 0)),
    postId: 300,
    isUnavailable: false,
    post: {
      id: 300,
      type: PostType.normal,
      deletedAt: null,
      parentPost: null,
      content: "post-30",
    },
  });
  assert.equal(page1.savedPosts[1].savedId, 20);

  // Deleted post and shared post with deleted parentPost return safe placeholders without post payload
  prisma.savedPosts.findMany = async () => [
    makeRow(2, { deletedAt: new Date("2026-12-09T21:38:00.000Z") }),
    makeRow(1, {
      type: PostType.shared,
      parentPost: { id: 20, deletedAt: new Date("2026-12-09T21:38:00.000Z") },
    }),
  ];
  const unavailablePage = await listSavedPostsService({
    currentUserId: 1,
    limit: 10,
  });
  assert.equal(unavailablePage.savedPosts.length, 2);
  assert.deepEqual(unavailablePage.savedPosts[0], {
    savedId: 2,
    savedAt: new Date(Date.UTC(2026, 11, 7, 10, 2, 0)),
    postId: 20,
    isUnavailable: true,
    message: "This post has been deleted",
    post: null,
  });
  assert.deepEqual(unavailablePage.savedPosts[1], {
    savedId: 1,
    savedAt: new Date(Date.UTC(2026, 11, 7, 10, 1, 0)),
    postId: 10,
    isUnavailable: true,
    message: "The original post has been deleted",
    post: null,
  });

  // Exactly limit rows -> hasMore: false, nextCursor: null
  prisma.savedPosts.findMany = async () => [makeRow(2), makeRow(1)];
  const exactPage = await listSavedPostsService({
    currentUserId: 1,
    limit: 2,
    cursor: 20,
  });
  assert.equal(exactPage.hasMore, false);
  assert.equal(exactPage.nextCursor, null);
  assert.equal(exactPage.savedPosts.length, 2);

  // Empty -> hasMore: false, nextCursor: null
  prisma.savedPosts.findMany = async () => [];
  const emptyPage = await listSavedPostsService({
    currentUserId: 1,
    limit: 10,
  });
  assert.equal(emptyPage.hasMore, false);
  assert.equal(emptyPage.nextCursor, null);
  assert.deepEqual(emptyPage.savedPosts, []);
});

test("listSavedPostsController validates limit/cursor and returns paginated payload", async () => {
  for (const invalidLimit of ["0", "51", "-1", "1.5", "abc", ""]) {
    const res = await runController(listSavedPostsController, {
      query: { limit: invalidLimit },
      user: { id: 1 },
    });
    assert.equal(res.statusCode, 400);
  }

  for (const invalidCursor of ["0", "-2", "1.5", "abc", ""]) {
    const res = await runController(listSavedPostsController, {
      query: { cursor: invalidCursor },
      user: { id: 1 },
    });
    assert.equal(res.statusCode, 400);
  }

  GroupRepository.prototype.getMyGroupIds = async () => [];
  FriendRepository.prototype.getMyFriendsIds = async () => [];
  const savedAt = new Date("2026-12-07T20:00:00.000Z");
  prisma.savedPosts.findMany = async () => [
    {
      id: 5,
      userId: 1,
      postId: 99,
      createdAt: savedAt,
      post: { id: 99, type: PostType.normal, deletedAt: null, parentPost: null },
    },
  ];

  const okRes = await runController(listSavedPostsController, {
    query: { limit: "10", cursor: "12" },
    user: { id: 1 },
  });
  assert.equal(okRes.statusCode, 200);
  assert.deepEqual(okRes.jsonCalls[0], {
    success: true,
    results: 1,
    data: {
      savedPosts: [
        {
          savedId: 5,
          savedAt,
          postId: 99,
          isUnavailable: false,
          post: { id: 99, type: PostType.normal, deletedAt: null, parentPost: null },
        },
      ],
      nextCursor: null,
      hasMore: false,
    },
  });
});

test("postRouter registers GET /saved before GET /:postId and mounts save/unsave routes", () => {
  const routes = postRouter.stack
    .filter((layer) => layer.route)
    .map((layer) => ({
      path: layer.route.path,
      methods: Object.keys(layer.route.methods),
    }));

  const savedGetIdx = routes.findIndex(
    (r) => r.path === "/saved" && r.methods.includes("get"),
  );
  const postByIdGetIdx = routes.findIndex(
    (r) => r.path === "/:postId" && r.methods.includes("get"),
  );
  const savePostIdx = routes.findIndex(
    (r) => r.path === "/:postId/save" && r.methods.includes("post"),
  );
  const unsavePostIdx = routes.findIndex(
    (r) => r.path === "/:postId/save" && r.methods.includes("delete"),
  );

  assert.ok(savedGetIdx !== -1, "GET /saved route should exist");
  assert.ok(postByIdGetIdx !== -1, "GET /:postId route should exist");
  assert.ok(
    savedGetIdx < postByIdGetIdx,
    "GET /saved must be registered before GET /:postId",
  );
  assert.ok(savePostIdx !== -1, "POST /:postId/save route should exist");
  assert.ok(unsavePostIdx !== -1, "DELETE /:postId/save route should exist");
});
