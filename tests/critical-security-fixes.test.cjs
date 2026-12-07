require("ts-node").register({ files: true });

const assert = require("node:assert/strict");
const { afterEach, test } = require("node:test");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const prisma = {
  post: { findMany: async () => [], findUnique: async () => null },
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
const filterFeed = require("../src/apis/posts/feed/filter-feed").default;
const createPostService = require("../src/apis/posts/create-post/service").default;
const createPostController = require("../src/apis/posts/create-post/controller").default;
const listPostsController = require("../src/apis/group/posts/list-posts/controller").default;

const originalPrismaPost = { ...prisma.post };
const originalGroupMethods = {
  getMember: GroupRepository.prototype.getMember,
  getGroup: GroupRepository.prototype.getGroup,
  listPosts: GroupRepository.prototype.listPosts,
};
const originalPostCreate = PostRepository.prototype.create;

afterEach(() => {
  Object.assign(prisma.post, originalPrismaPost);
  Object.assign(GroupRepository.prototype, originalGroupMethods);
  PostRepository.prototype.create = originalPostCreate;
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

test("Fix #1: feed and postDetailsById project only public author fields (no password/email)", async () => {
  let feedArgs;
  let detailsArgs;
  prisma.post.findMany = async (args) => {
    feedArgs = args;
    return [];
  };
  prisma.post.findUnique = async (args) => {
    detailsArgs = args;
    return null;
  };

  const repo = new PostRepository();
  await repo.feed({ currentUserId: 1, myGroupIds: [10], myFriendIds: [2], limit: 10 });
  await repo.postDetailsById({ postId: 5 });

  assertSafeAuthorSelect(feedArgs.include.author);
  assertSafeAuthorSelect(feedArgs.include.parentPost.include.author);
  assertSafeAuthorSelect(feedArgs.include.sharedFromPost.select.author);

  assertSafeAuthorSelect(detailsArgs.include.author);
  assertSafeAuthorSelect(detailsArgs.include.parentPost.include.author);
  assertSafeAuthorSelect(detailsArgs.include.sharedFromPost.select.author);
});

test("Fix #2: POST /post/create enforces group permissions and validates groupId", async () => {
  let createCalls = 0;
  PostRepository.prototype.create = async (data) => {
    createCalls += 1;
    return data;
  };

  GroupRepository.prototype.getGroup = async () => ({
    id: 10,
    isPrivate: true,
    canAnyOneWritePost: false,
  });
  GroupRepository.prototype.getMember = async () => null;

  await assert.rejects(
    createPostService({ userId: 4, groupId: 10, content: "hi" }),
    (err) => err instanceof AppError && err.statusCode === 403,
  );
  assert.equal(createCalls, 0);

  GroupRepository.prototype.getMember = async () => ({ role: GroupRole.member });
  const pendingPost = await createPostService({ userId: 3, groupId: 10, content: "hi" });
  assert.equal(pendingPost.status, PostStatus.pending);

  const profilePost = await createPostService({ userId: 1, groupId: null, content: "hi" });
  assert.equal(profilePost.status, PostStatus.approved);

  for (const invalidGroupId of ["invalid", "-1", "0"]) {
    const res = await runController(createPostController, {
      user: { id: 1 },
      body: { content: "hi", groupId: invalidGroupId },
      files: [],
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonCalls[0].success, false);
  }
  assert.equal(createCalls, 2);
});

test("Fix #3: feed query and filterFeed block private-group posts for non-members", async () => {
  let feedArgs;
  prisma.post.findMany = async (args) => {
    feedArgs = args;
    return [];
  };

  await new PostRepository().feed({
    currentUserId: 1,
    myGroupIds: [10],
    myFriendIds: [2],
    limit: 10,
  });

  const branches = feedArgs.where.OR;
  assert.equal(branches.length, 3);
  assert.deepEqual(branches[0], {
    userId: 1,
    OR: [{ groupId: null }, { group: { isPrivate: false } }],
  });
  assert.deepEqual(branches[1], {
    groupId: { in: [10] },
  });
  assert.deepEqual(branches[2], {
    userId: { in: [2] },
    isPrivate: false,
    OR: [{ groupId: null }, { group: { isPrivate: false } }],
  });

  const privateGroupNormalPost = {
    id: 100,
    type: "normal",
    parentPostId: null,
    groupId: 20,
    group: { isPrivate: true },
  };
  const publicGroupNormalPost = {
    id: 101,
    type: "normal",
    parentPostId: null,
    groupId: 30,
    group: { isPrivate: false },
  };
  const profileNormalPost = {
    id: 102,
    type: "normal",
    parentPostId: null,
    groupId: null,
    group: null,
  };

  assert.deepEqual(
    filterFeed(
      [privateGroupNormalPost, publicGroupNormalPost, profileNormalPost],
      1,
      [2],
      [10],
    ),
    [publicGroupNormalPost, profileNormalPost],
  );

  assert.deepEqual(
    filterFeed([privateGroupNormalPost], 1, [2], [10, 20]),
    [privateGroupNormalPost],
  );
});

test("Fix #4: listPostsController passes (groupId, userId, status), validates status, and responds once", async () => {
  const calls = {};
  GroupRepository.prototype.getGroup = async (groupId) => {
    calls.getGroupId = groupId;
    return { id: groupId, isPrivate: false };
  };
  GroupRepository.prototype.getMember = async (groupId, userId) => {
    calls.getMemberArgs = [groupId, userId];
    return { role: GroupRole.admin };
  };
  GroupRepository.prototype.listPosts = async (groupId, status, limit, cursor) => {
    calls.listPostsArgs = [groupId, status, limit, cursor];
    return [];
  };

  const res = await runController(listPostsController, {
    params: { groupId: "77" },
    user: { id: 5 },
    query: { status: postStatus.pending },
  });

  assert.equal(calls.getGroupId, 77);
  assert.deepEqual(calls.getMemberArgs, [77, 5]);
  assert.deepEqual(calls.listPostsArgs, [77, postStatus.pending, 10, undefined]);
  assert.equal(res.statusCode, 200);
  assert.equal(res.jsonCalls.length, 1);
  assert.deepEqual(res.jsonCalls[0], { success: true, data: [], nextCursor: null });

  const badStatusRes = await runController(listPostsController, {
    params: { groupId: "77" },
    user: { id: 5 },
    query: { status: "hacked" },
  });
  assert.equal(badStatusRes.statusCode, 400);
  assert.equal(badStatusRes.jsonCalls[0].success, false);
});

test("Fix #5: environment.ts throws when JWT secrets are missing instead of using 'secret'", () => {
  const projectRoot = path.resolve(__dirname, "..");

  const runWithEnv = (extraEnv) =>
    spawnSync(
      process.execPath,
      [
        "-r",
        "ts-node/register",
        "-e",
        "require('dotenv').config = () => ({ parsed: {} }); require('./src/config/environment');",
      ],
      {
        cwd: projectRoot,
        env: { ...process.env, ...extraEnv },
        encoding: "utf8",
      },
    );

  const missingAccess = runWithEnv({
    JWT_TOKEN_SECRET_KEY: "",
    JWT_REFRESH_SECRET_KEY: "valid-refresh-secret",
  });
  assert.notEqual(missingAccess.status, 0);
  assert.match(missingAccess.stderr, /Missing required environment variable: JWT_TOKEN_SECRET_KEY/);

  const missingRefresh = runWithEnv({
    JWT_TOKEN_SECRET_KEY: "valid-access-secret",
    JWT_REFRESH_SECRET_KEY: "",
  });
  assert.notEqual(missingRefresh.status, 0);
  assert.match(missingRefresh.stderr, /Missing required environment variable: JWT_REFRESH_SECRET_KEY/);
});
