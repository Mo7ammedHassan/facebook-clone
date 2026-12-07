require("ts-node").register({ files: true });

const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const prisma = {
  post: {
    create: async () => ({}),
    findMany: async () => [],
    findUnique: async () => null,
    update: async () => ({}),
  },
  membersOfGroup: { findMany: async () => [] },
  $transaction: async (fn) => fn(prisma),
};
const prismaModule = require.resolve("../src/config/prisma-client.config");
require.cache[prismaModule] = { exports: { __esModule: true, default: prisma } };

const PostRepositoryModule = require("../src/Repositories/post.repository");
const PostRepository = PostRepositoryModule.default;
const { PostStatus, PostType } = PostRepositoryModule;
const GroupRepository = require("../src/Repositories/group.repository").default;
const GroupRole = require("../src/enums/group-role").default;
const postStatus = require("../src/enums/post-status").default;
const AppError = require("../src/utils/app-error").default;

const createPostController = require("../src/apis/posts/create-post/controller").default;
const createPostService = require("../src/apis/posts/create-post/service").default;
const createPostWithoutImageController =
  require("../src/apis/posts/create post without image/controller").default;
const updatePostController = require("../src/apis/posts/update-post/controller").default;
const updatePostService = require("../src/apis/posts/update-post/service").default;
const softDeletePostController = require("../src/apis/posts/soft-delete/controller").default;
const softDeletePostService = require("../src/apis/posts/soft-delete/service").default;
const feedController = require("../src/apis/posts/feed/controller").default;
const listPostsController = require("../src/apis/group/posts/list-posts/controller").default;
const createGroupPostController =
  require("../src/apis/group/posts/create-post/controller").default;
const createGroupPostService =
  require("../src/apis/group/posts/create-post/service").default;
const getUserTimelineController =
  require("../src/apis/posts/user-timeline/controller").default;
const postRouter = require("../src/apis/posts/post.route").default;
const canViewPost = require("../src/apis/posts/can-view-post").default;
const filterFeed = require("../src/apis/posts/feed/filter-feed").default;
const FriendRepository = require("../src/Repositories/friends.repository").default;

const originalPrismaPost = { ...prisma.post };
const originalPostProto = {
  create: PostRepository.prototype.create,
  postDetailsById: PostRepository.prototype.postDetailsById,
  update: PostRepository.prototype.update,
  updateShareComment: PostRepository.prototype.updateShareComment,
  updateSharePost: PostRepository.prototype.updateSharePost,
  softDelete: PostRepository.prototype.softDelete,
  feed: PostRepository.prototype.feed,
  userTimeline: PostRepository.prototype.userTimeline,
  findPostAccessData: PostRepository.prototype.findPostAccessData,
};
const originalGroupProto = {
  getGroup: GroupRepository.prototype.getGroup,
  getMember: GroupRepository.prototype.getMember,
  listPosts: GroupRepository.prototype.listPosts,
};
const originalFriendProto = {
  areAcceptedFriends: FriendRepository.prototype.areAcceptedFriends,
};

afterEach(() => {
  Object.assign(prisma.post, originalPrismaPost);
  Object.assign(PostRepository.prototype, originalPostProto);
  Object.assign(GroupRepository.prototype, originalGroupProto);
  Object.assign(FriendRepository.prototype, originalFriendProto);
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

const makeTempUpload = (name = "test-upload.png") => {
  const filePath = path.join(
    os.tmpdir(),
    `fb-clone-${Date.now()}-${Math.random().toString(16).slice(2)}-${name}`,
  );
  fs.writeFileSync(filePath, "dummy");
  return filePath;
};

test("POST /post/create: handles isPrivate on profile posts, rejects on group posts, rejects empty posts, and cleans up files", async () => {
  let lastCreateArg = null;
  prisma.post.create = async (args) => {
    lastCreateArg = args;
    return { id: 1, ...args.data };
  };

  const resPrivate = await runController(createPostController, {
    user: { id: 1 },
    body: { content: "Secret thoughts", isPrivate: "true" },
    files: [],
  });
  assert.equal(resPrivate.statusCode, 201);
  assert.equal(lastCreateArg.data.isPrivate, true);

  const resPublic = await runController(createPostController, {
    user: { id: 1 },
    body: { content: "Public thoughts", isPrivate: false },
    files: [],
  });
  assert.equal(resPublic.statusCode, 201);
  assert.equal(lastCreateArg.data.isPrivate, false);

  const emptyRes = await runController(createPostController, {
    user: { id: 1 },
    body: { content: "   " },
    files: [],
  });
  assert.equal(emptyRes.statusCode, 400);
  assert.equal(emptyRes.jsonCalls[0].success, false);

  const tempFileInvalidBool = makeTempUpload("bad-bool.png");
  const badBoolRes = await runController(createPostController, {
    user: { id: 1 },
    body: { content: "hi", isPrivate: "maybe" },
    files: [{ originalname: "bad-bool.png", path: tempFileInvalidBool }],
  });
  assert.equal(badBoolRes.statusCode, 400);
  assert.equal(fs.existsSync(tempFileInvalidBool), false);

  const tempFileGroupPrivate = makeTempUpload("group-private.png");
  await assert.rejects(
    createPostService({
      userId: 1,
      groupId: 10,
      content: "hi",
      isPrivate: true,
      images: [
        {
          publicId: "p1",
          fileName: "group-private.png",
          filePath: tempFileGroupPrivate,
          orderIndex: 0,
        },
      ],
    }),
    (err) => err instanceof AppError && err.statusCode === 400 && /Group posts cannot set isPrivate/i.test(err.message),
  );
  assert.equal(fs.existsSync(tempFileGroupPrivate), false);
});

test("POST /post/create-without-image: validates content & isPrivate", async () => {
  let createdData = null;
  PostRepository.prototype.create = async (data) => {
    createdData = data;
    return { id: 5, ...data };
  };

  const okRes = await runController(createPostWithoutImageController, {
    user: { id: 2 },
    body: { content: "  hello world  ", isPrivate: true },
  });
  assert.equal(okRes.statusCode, 201);
  assert.deepEqual(createdData, { userId: 2, content: "hello world", isPrivate: true });

  const badBool = await runController(createPostWithoutImageController, {
    user: { id: 2 },
    body: { content: "hello", isPrivate: "yes" },
  });
  assert.equal(badBool.statusCode, 400);

  const emptyContent = await runController(createPostWithoutImageController, {
    user: { id: 2 },
    body: { content: "   " },
  });
  assert.equal(emptyContent.statusCode, 400);
});

test("PATCH /post/:postId: supports isPrivate on normal and shared profile posts, rejects on group posts and invalid inputs", async () => {
  let updatedPostData = null;
  let updatedSharePostArgs = null;

  prisma.post.findUnique = async ({ where }) => ({
    id: where.id,
    content: "updated",
    isPrivate: true,
    images: [],
  });
  prisma.post.update = async (args) => {
    updatedPostData = args.data;
    return { id: args.where.id, ...args.data };
  };
  prisma.postImage = { findMany: async () => [] };

  PostRepository.prototype.postDetailsById = async ({ postId }) => {
    if (postId === 1) {
      return { id: 1, userId: 9, type: PostType.normal, deletedAt: null, images: [], group: null };
    }
    if (postId === 2) {
      return { id: 2, userId: 9, type: PostType.shared, deletedAt: null, images: [], group: null };
    }
    if (postId === 3) {
      return {
        id: 3,
        userId: 9,
        type: PostType.normal,
        deletedAt: null,
        images: [],
        group: { id: 10, isPrivate: false },
      };
    }
    return null;
  };

  const normalRes = await runController(updatePostController, {
    params: { postId: "1" },
    user: { id: 9 },
    body: { isPrivate: "true" },
    files: [],
  });
  assert.equal(normalRes.statusCode, 200);
  assert.deepEqual(updatedPostData, { isPrivate: true });

  PostRepository.prototype.updateSharePost = async (postId, data) => {
    updatedSharePostArgs = { postId, data };
    return { id: postId, ...data };
  };
  const sharedRes = await runController(updatePostController, {
    params: { postId: "2" },
    user: { id: 9 },
    body: { isPrivate: false },
    files: [],
  });
  assert.equal(sharedRes.statusCode, 200);
  assert.deepEqual(updatedSharePostArgs, {
    postId: 2,
    data: { commentOnPost: undefined, isPrivate: false },
  });

  await assert.rejects(
    updatePostService(3, { isPrivate: true }, 9),
    (err) => err instanceof AppError && err.statusCode === 400 && /Group posts cannot set isPrivate/i.test(err.message),
  );

  await assert.rejects(
    runController(updatePostController, {
      params: { postId: "1" },
      user: { id: 9 },
      body: { isPrivate: "invalid" },
      files: [],
    }),
    (err) => err instanceof AppError && err.statusCode === 400 && /isPrivate must be a boolean/i.test(err.message),
  );

  const emptyRes = await runController(updatePostController, {
    params: { postId: "1" },
    user: { id: 9 },
    body: {},
    files: [],
  });
  assert.equal(emptyRes.statusCode, 400);
});

test("DELETE /post/:postId: returns 404 for already soft-deleted posts and rejects invalid postId", async () => {
  PostRepository.prototype.postDetailsById = async () => ({
    id: 20,
    userId: 5,
    deletedAt: new Date(),
    group: null,
  });

  await assert.rejects(
    softDeletePostService(20, 5),
    (err) => err instanceof AppError && err.statusCode === 404,
  );

  for (const badId of ["0", "-3", "abc", "1.5"]) {
    const res = await runController(softDeletePostController, {
      params: { postId: badId },
      user: { id: 5 },
    });
    assert.equal(res.statusCode, 400);
  }
});

test("GET /post/feed: rejects invalid limit and cursor query params", async () => {
  for (const badLimit of ["0", "-5", "51", "abc", "1.5", ""]) {
    const res = await runController(feedController, {
      user: { id: 1 },
      query: { limit: badLimit },
    });
    assert.equal(res.statusCode, 400);
  }

  for (const badCursor of ["0", "-2", "abc", "2.5", ""]) {
    const res = await runController(feedController, {
      user: { id: 1 },
      query: { cursor: badCursor },
    });
    assert.equal(res.statusCode, 400);
  }
});

test("GET /group/:groupId/posts/list: validates limit & cursor and forwards pagination to GroupRepository.listPosts", async () => {
  let capturedQuery = null;
  prisma.post.findMany = async (args) => {
    capturedQuery = args;
    return [{ id: 99 }, { id: 88 }];
  };

  GroupRepository.prototype.getGroup = async () => ({ id: 10, isPrivate: false });
  GroupRepository.prototype.getMember = async () => ({ role: GroupRole.member });

  const res = await runController(listPostsController, {
    params: { groupId: "10" },
    user: { id: 1 },
    query: { status: postStatus.approved, limit: "2", cursor: "120" },
  });

  assert.equal(res.statusCode, 200);
  assert.equal(capturedQuery.take, 2);
  assert.equal(capturedQuery.skip, 1);
  assert.deepEqual(capturedQuery.cursor, { id: 120 });
  assert.equal(res.jsonCalls[0].nextCursor, 88);

  const badLimit = await runController(listPostsController, {
    params: { groupId: "10" },
    user: { id: 1 },
    query: { limit: "0" },
  });
  assert.equal(badLimit.statusCode, 400);

  const badCursor = await runController(listPostsController, {
    params: { groupId: "10" },
    user: { id: 1 },
    query: { cursor: "-1" },
  });
  assert.equal(badCursor.statusCode, 400);
});

test("POST /group/:groupId/posts/create: returns single 400 response, supports image-only with index orderIndex, and cleans up files on error", async () => {
  const badGroupRes = await runController(createGroupPostController, {
    params: { groupId: "bad" },
    user: { id: 1 },
    body: { content: "hi" },
    files: [],
  });
  assert.equal(badGroupRes.statusCode, 400);
  assert.equal(badGroupRes.jsonCalls.length, 1);

  const emptyPostRes = await runController(createGroupPostController, {
    params: { groupId: "10" },
    user: { id: 1 },
    body: {},
    files: [],
  });
  assert.equal(emptyPostRes.statusCode, 400);
  assert.equal(emptyPostRes.jsonCalls.length, 1);

  let createdImages = null;
  GroupRepository.prototype.getGroup = async () => ({
    id: 10,
    isPrivate: false,
    canAnyOneWritePost: true,
  });
  GroupRepository.prototype.getMember = async () => ({ role: GroupRole.member });
  PostRepository.prototype.create = async (data) => {
    createdImages = data.images;
    return data;
  };

  const imgOnlyRes = await runController(createGroupPostController, {
    params: { groupId: "10" },
    user: { id: 1 },
    body: {},
    files: [
      { originalname: "a.png", path: "uploads/a.png" },
      { originalname: "b.png", path: "uploads/b.png" },
    ],
  });
  assert.equal(imgOnlyRes.statusCode, 201);
  assert.equal(createdImages[0].orderIndex, 0);
  assert.equal(createdImages[1].orderIndex, 1);

  const orphanPath = makeTempUpload("group-fail.png");
  GroupRepository.prototype.getGroup = async () => null;
  await assert.rejects(
    createGroupPostService({
      userId: 1,
      groupId: 999,
      content: "hi",
      images: [
        {
          publicId: "p1",
          fileName: "group-fail.png",
          filePath: orphanPath,
          orderIndex: 0,
        },
      ],
    }),
    (err) => err instanceof AppError && err.statusCode === 404,
  );
  assert.equal(fs.existsSync(orphanPath), false);
});

test("PostRepository.userTimeline: constructs filtered cursor query with safe publicAuthorSelect", async () => {
  const queries = [];
  prisma.post.findMany = async (args) => {
    queries.push(args);
    return [];
  };

  const repo = new PostRepository();
  await repo.userTimeline({
    targetUserId: 7,
    includePrivatePosts: false,
    limit: 15,
    cursor: 300,
  });
  await repo.userTimeline({
    targetUserId: 7,
    includePrivatePosts: true,
    limit: 10,
  });

  const publicQuery = queries[0];
  assert.equal(publicQuery.take, 15);
  assert.equal(publicQuery.skip, 1);
  assert.deepEqual(publicQuery.cursor, { id: 300 });
  assert.deepEqual(publicQuery.where, {
    userId: 7,
    groupId: null,
    deletedAt: null,
    status: PostStatus.approved,
    isPrivate: false,
  });
  assert.equal(publicQuery.include.author.select.password, undefined);
  assert.equal(publicQuery.include.author.select.email, undefined);

  const privateIncludedQuery = queries[1];
  assert.equal(privateIncludedQuery.where.isPrivate, undefined);
  assert.equal(privateIncludedQuery.skip, undefined);
});

test("User Timeline route and controller validation", async () => {
  const getRoutes = postRouter.stack
    .filter((layer) => layer.route && layer.route.methods.get)
    .map((layer) => layer.route.path);

  const timelineIdx = getRoutes.indexOf("/user/:username");
  const byIdIdx = getRoutes.indexOf("/:postId");
  assert.ok(timelineIdx !== -1, "/user/:username GET route must be registered");
  assert.ok(byIdIdx !== -1, "/:postId GET route must be registered");
  assert.ok(timelineIdx < byIdIdx, "/user/:username must be registered before /:postId");

  const badUsername = await runController(getUserTimelineController, {
    params: { username: "   " },
    user: { id: 1 },
    query: {},
  });
  assert.equal(badUsername.statusCode, 400);

  const badLimit = await runController(getUserTimelineController, {
    params: { username: "alice" },
    user: { id: 1 },
    query: { limit: "99" },
  });
  assert.equal(badLimit.statusCode, 400);

  const badCursor = await runController(getUserTimelineController, {
    params: { username: "alice" },
    user: { id: 1 },
    query: { cursor: "0" },
  });
  assert.equal(badCursor.statusCode, 400);
});

test("Post.isPrivate (Only Me): canViewPost and filterFeed hide private posts even from accepted friends, showing only to author", async () => {
  let accessQuery = null;
  prisma.post.findUnique = async (args) => {
    accessQuery = args;
    return null;
  };
  await new PostRepository().findPostAccessData(500);
  assert.equal(accessQuery.select.author.select.isPrivate, undefined);
  assert.deepEqual(accessQuery.select.author.select.profile, {
    select: { isPrivate: true },
  });

  const onlyMePost = {
    id: 500,
    userId: 10,
    isPrivate: true,
    deletedAt: null,
    status: PostStatus.approved,
    author: { id: 10, profile: { isPrivate: false } },
    group: null,
    parentPostId: null,
  };
  PostRepository.prototype.findPostAccessData = async () => onlyMePost;
  FriendRepository.prototype.areAcceptedFriends = async () => true;

  assert.equal(await canViewPost(2, 500), false);
  assert.equal(await canViewPost(10, 500), true);

  const friendsOnlyProfilePost = {
    id: 501,
    userId: 10,
    isPrivate: false,
    deletedAt: null,
    status: PostStatus.approved,
    author: { id: 10, profile: { isPrivate: true } },
    group: null,
    parentPostId: null,
  };
  PostRepository.prototype.findPostAccessData = async () => friendsOnlyProfilePost;
  assert.equal(await canViewPost(2, 501), true);
  FriendRepository.prototype.areAcceptedFriends = async () => false;
  assert.equal(await canViewPost(2, 501), false);

  const feedPosts = [
    { id: 1, userId: 10, type: "normal", parentPostId: null, isPrivate: true, groupId: null, group: null },
    { id: 2, userId: 2, type: "normal", parentPostId: null, isPrivate: true, groupId: null, group: null },
  ];
  assert.deepEqual(
    filterFeed(feedPosts, 2, [10], []).map((p) => p.id),
    [2],
  );
});
