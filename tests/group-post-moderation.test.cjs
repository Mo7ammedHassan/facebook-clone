require("ts-node").register({ files: true });

const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");

const defaultPostMethods = {
  findUnique: async () => null,
  updateMany: async () => ({ count: 0 }),
};

const prisma = {
  post: { ...defaultPostMethods },
  $transaction: async (work) => work({ post: prisma.post }),
};

const prismaModule = require.resolve("../src/config/prisma-client.config");
require.cache[prismaModule] = { exports: { __esModule: true, default: prisma } };

const GroupRepository = require("../src/Repositories/group.repository").default;
const PostRepositoryModule = require("../src/Repositories/post.repository");
const PostRepository = PostRepositoryModule.default;
const { PostStatus } = PostRepositoryModule;
const GroupRole = require("../src/enums/group-role").default;
const AppError = require("../src/utils/app-error").default;
const updateGroupPostStatusService = require("../src/apis/group/posts/update-post-status/service").default;
const updateGroupPostStatusController = require("../src/apis/group/posts/update-post-status/controller").default;
const { updateGroupPostStatusSchema } = require("../src/apis/group/posts/update-post-status/validation");
const groupRouter = require("../src/apis/group/router").default;

const originalGroupMethods = {
  getGroup: GroupRepository.prototype.getGroup,
  getMember: GroupRepository.prototype.getMember,
};

const originalPostMethods = {
  findGroupPostForReview: PostRepository.prototype.findGroupPostForReview,
  updatePendingGroupPostStatus: PostRepository.prototype.updatePendingGroupPostStatus,
};

afterEach(() => {
  Object.assign(GroupRepository.prototype, originalGroupMethods);
  Object.assign(PostRepository.prototype, originalPostMethods);
  prisma.post = { ...defaultPostMethods };
  prisma.$transaction = async (work) => work({ post: prisma.post });
});

const pendingPost = (overrides = {}) => ({
  id: 100,
  groupId: 10,
  status: PostStatus.pending,
  deletedAt: null,
  ...overrides,
});

const configureServiceMocks = ({
  group = { id: 10, isPrivate: false },
  member = { role: GroupRole.owner },
  post = pendingPost(),
  updatedResult = {
    id: 100,
    groupId: 10,
    userId: 55,
    status: PostStatus.approved,
    approvedById: 1,
    approvedAt: new Date("2026-11-30T00:00:00.000Z"),
    updatedAt: new Date("2026-11-30T00:00:00.000Z"),
  },
} = {}) => {
  GroupRepository.prototype.getGroup = async () => group;
  GroupRepository.prototype.getMember = async () => member;
  PostRepository.prototype.findGroupPostForReview = async () => post;
  PostRepository.prototype.updatePendingGroupPostStatus = async (data) =>
    updatedResult === null
      ? null
      : {
          ...updatedResult,
          status: data.status,
          approvedById: data.status === PostStatus.approved ? data.actorId : null,
          approvedAt:
            data.status === PostStatus.approved ? new Date("2026-11-30T00:00:00.000Z") : null,
        };
};

test("owner approves a pending group post and repository atomically sets approver metadata", async () => {
  let repoPayload = null;
  configureServiceMocks({ member: { role: GroupRole.owner } });
  const baseUpdate = PostRepository.prototype.updatePendingGroupPostStatus;
  PostRepository.prototype.updatePendingGroupPostStatus = async (data) => {
    repoPayload = data;
    return baseUpdate(data);
  };

  const result = await updateGroupPostStatusService({
    groupId: 10,
    postId: 100,
    actorId: 7,
    status: PostStatus.approved,
  });

  assert.deepEqual(repoPayload, {
    groupId: 10,
    postId: 100,
    actorId: 7,
    status: PostStatus.approved,
  });
  assert.equal(result.status, PostStatus.approved);
  assert.equal(result.approvedById, 7);
  assert.ok(result.approvedAt instanceof Date);

  // Verify real repository transaction query shape for approval
  let updateManyArgs = null;
  let findUniqueArgs = null;
  prisma.post.updateMany = async (args) => {
    updateManyArgs = args;
    return { count: 1 };
  };
  prisma.post.findUnique = async (args) => {
    findUniqueArgs = args;
    return {
      id: 100,
      groupId: 10,
      userId: 55,
      status: PostStatus.approved,
      approvedById: 7,
      approvedAt: updateManyArgs.data.approvedAt,
      updatedAt: new Date(),
    };
  };

  const repoResult = await originalPostMethods.updatePendingGroupPostStatus.call(
    new PostRepository(),
    { groupId: 10, postId: 100, actorId: 7, status: PostStatus.approved },
  );

  assert.deepEqual(updateManyArgs.where, {
    id: 100,
    groupId: 10,
    status: PostStatus.pending,
    deletedAt: null,
  });
  assert.equal(updateManyArgs.data.status, PostStatus.approved);
  assert.equal(updateManyArgs.data.approvedById, 7);
  assert.ok(updateManyArgs.data.approvedAt instanceof Date);
  assert.deepEqual(findUniqueArgs.where, { id: 100 });
  assert.equal(repoResult.approvedById, 7);
});

test("admin rejects a pending group post and repository clears approver metadata", async () => {
  configureServiceMocks({ member: { role: GroupRole.admin } });

  const result = await updateGroupPostStatusService({
    groupId: 10,
    postId: 100,
    actorId: 8,
    status: PostStatus.rejected,
  });

  assert.equal(result.status, PostStatus.rejected);
  assert.equal(result.approvedById, null);
  assert.equal(result.approvedAt, null);

  let updateManyArgs = null;
  prisma.post.updateMany = async (args) => {
    updateManyArgs = args;
    return { count: 1 };
  };
  prisma.post.findUnique = async () => ({
    id: 100,
    groupId: 10,
    userId: 55,
    status: PostStatus.rejected,
    approvedById: null,
    approvedAt: null,
    updatedAt: new Date(),
  });

  const repoResult = await originalPostMethods.updatePendingGroupPostStatus.call(
    new PostRepository(),
    { groupId: 10, postId: 100, actorId: 8, status: PostStatus.rejected },
  );

  assert.equal(updateManyArgs.data.status, PostStatus.rejected);
  assert.equal(updateManyArgs.data.approvedById, null);
  assert.equal(updateManyArgs.data.approvedAt, null);
  assert.equal(repoResult.status, PostStatus.rejected);
  assert.equal(repoResult.approvedById, null);
});

test("missing group throws 404", async () => {
  configureServiceMocks({ group: null, member: null, post: null });

  await assert.rejects(
    updateGroupPostStatusService({
      groupId: 999,
      postId: 100,
      actorId: 1,
      status: PostStatus.approved,
    }),
    (err) => err instanceof AppError && err.statusCode === 404,
  );
});

test("non-members, ex-members, and regular members get 403 even when post does not exist", async () => {
  for (const member of [null, { role: GroupRole.member }]) {
    configureServiceMocks({ member, post: null });
    await assert.rejects(
      updateGroupPostStatusService({
        groupId: 10,
        postId: 999,
        actorId: 3,
        status: PostStatus.approved,
      }),
      (err) => err instanceof AppError && err.statusCode === 403,
    );
  }
});

test("missing, soft-deleted, profile, or cross-group posts return 404", async () => {
  const invalidPosts = [
    null,
    pendingPost({ deletedAt: new Date() }),
    pendingPost({ groupId: null }),
    pendingPost({ groupId: 20 }),
  ];

  for (const post of invalidPosts) {
    configureServiceMocks({ member: { role: GroupRole.owner }, post });
    await assert.rejects(
      updateGroupPostStatusService({
        groupId: 10,
        postId: 100,
        actorId: 1,
        status: PostStatus.approved,
      }),
      (err) => err instanceof AppError && err.statusCode === 404,
    );
  }
});

test("already approved or rejected posts return 409 conflict", async () => {
  for (const status of [PostStatus.approved, PostStatus.rejected]) {
    configureServiceMocks({
      member: { role: GroupRole.admin },
      post: pendingPost({ status }),
    });
    await assert.rejects(
      updateGroupPostStatusService({
        groupId: 10,
        postId: 100,
        actorId: 1,
        status: PostStatus.approved,
      }),
      (err) => err instanceof AppError && err.statusCode === 409,
    );
  }
});

test("concurrent review race returning count 0 from updateMany returns null in repo and throws 409 in service", async () => {
  let findUniqueCalled = false;
  prisma.post.updateMany = async () => ({ count: 0 });
  prisma.post.findUnique = async () => {
    findUniqueCalled = true;
    return null;
  };

  const repoResult = await originalPostMethods.updatePendingGroupPostStatus.call(
    new PostRepository(),
    { groupId: 10, postId: 100, actorId: 1, status: PostStatus.approved },
  );
  assert.equal(repoResult, null);
  assert.equal(findUniqueCalled, false);

  configureServiceMocks({
    member: { role: GroupRole.owner },
    post: pendingPost(),
    updatedResult: null,
  });

  await assert.rejects(
    updateGroupPostStatusService({
      groupId: 10,
      postId: 100,
      actorId: 1,
      status: PostStatus.approved,
    }),
    (err) => err instanceof AppError && err.statusCode === 409,
  );
});

test("validation schema enforces approved/rejected only and rejects empty or unknown fields", () => {
  assert.deepEqual(updateGroupPostStatusSchema.parse({ status: "approved" }), {
    status: "approved",
  });
  assert.deepEqual(updateGroupPostStatusSchema.parse({ status: "rejected" }), {
    status: "rejected",
  });

  assert.throws(() => updateGroupPostStatusSchema.parse(undefined));
  assert.throws(() => updateGroupPostStatusSchema.parse({}));
  assert.throws(() => updateGroupPostStatusSchema.parse({ status: "pending" }));
  assert.throws(() => updateGroupPostStatusSchema.parse({ status: "invalid" }));
  assert.throws(() =>
    updateGroupPostStatusSchema.parse({ status: "approved", extra: true }),
  );
});

test("controller and groupRouter handle params validation, responses, and route registration", async () => {
  const invokeController = (req) =>
    new Promise((resolve, reject) => {
      const res = {
        statusCode: 0,
        body: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          resolve(this);
          return this;
        },
      };
      updateGroupPostStatusController(req, res, (err) => {
        if (err) reject(err);
      });
    });

  for (const [groupId, postId] of [
    ["abc", "1"],
    ["0", "1"],
    ["-1", "1"],
    ["1", "abc"],
    ["1", "0"],
    ["1", "-5"],
  ]) {
    const res = await invokeController({
      params: { groupId, postId },
      body: { status: PostStatus.approved },
      user: { id: 1 },
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
  }

  configureServiceMocks({ member: { role: GroupRole.owner } });
  const approvedRes = await invokeController({
    params: { groupId: "10", postId: "100" },
    body: { status: PostStatus.approved },
    user: { id: 7 },
  });
  assert.equal(approvedRes.statusCode, 200);
  assert.equal(approvedRes.body.success, true);
  assert.equal(approvedRes.body.message, "Post approved successfully");
  assert.equal(approvedRes.body.data.status, PostStatus.approved);

  const rejectedRes = await invokeController({
    params: { groupId: "10", postId: "100" },
    body: { status: PostStatus.rejected },
    user: { id: 8 },
  });
  assert.equal(rejectedRes.statusCode, 200);
  assert.equal(rejectedRes.body.success, true);
  assert.equal(rejectedRes.body.message, "Post rejected successfully");
  assert.equal(rejectedRes.body.data.status, PostStatus.rejected);

  const moderationLayer = groupRouter.stack.find(
    (layer) =>
      layer.route?.path === "/:groupId/posts/:postId/status" &&
      layer.route.methods.patch,
  );
  assert.ok(moderationLayer);
  assert.ok(groupRouter.stack.some((layer) => layer.name === "authenticate"));
});
