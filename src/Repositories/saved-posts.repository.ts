import type { Prisma } from "../../generated/prisma/client";
import prisma from "../config/prisma-client.config";
import {
  PostStatus,
  PostType,
  publicAuthorSelect,
  sharedFromPostSelect,
} from "./post.repository";

/**
 * Builds a Prisma visibility filter for a single Post node matching canViewPost rules.
 */
export const buildPostNodeVisibilityWhere = (
  currentUserId: number,
  myFriendIds: number[],
  myGroupIds: number[],
): Prisma.PostWhereInput => ({
  deletedAt: null,
  status: PostStatus.approved,
  AND: [
    // Post.isPrivate ("Only Me") -> author only
    { OR: [{ userId: currentUserId }, { isPrivate: false }] },

    // Profile.isPrivate ("Friends Only") -> author, accepted friend, public profile, or no profile
    {
      OR: [
        { userId: currentUserId },
        { userId: { in: myFriendIds } },
        { author: { profile: { is: null } } },
        { author: { profile: { is: { isPrivate: false } } } },
      ],
    },

    // Group.isPrivate -> active member only (or non-group / public group)
    {
      OR: [
        { groupId: null },
        { group: { is: { isPrivate: false } } },
        { groupId: { in: myGroupIds } },
      ],
    },
  ],
});

/**
 * Builds a Prisma visibility filter for saved posts, enforcing root visibility for shared posts.
 */
export const buildVisibleSavedPostWhere = (
  currentUserId: number,
  myFriendIds: number[],
  myGroupIds: number[],
): Prisma.PostWhereInput => {
  const canSeePost = buildPostNodeVisibilityWhere(
    currentUserId,
    myFriendIds,
    myGroupIds,
  );

  return {
    AND: [
      canSeePost,
      {
        OR: [
          { type: { not: PostType.shared }, parentPostId: null },
          {
            type: PostType.shared,
            parentPostId: { not: null },
            parentPost: { is: canSeePost },
          },
        ],
      },
    ],
  };
};

/**
 * Builds the SavedPosts `post` relation filter:
 * - visible normal/shared posts, OR
 * - deleted saved posts (to surface safe unavailable placeholders), OR
 * - visible shared posts whose original parent post was deleted.
 */
export const buildListSavedPostsPostWhere = (
  currentUserId: number,
  myFriendIds: number[],
  myGroupIds: number[],
): Prisma.PostWhereInput => {
  const canSeePost = buildPostNodeVisibilityWhere(
    currentUserId,
    myFriendIds,
    myGroupIds,
  );

  return {
    OR: [
      buildVisibleSavedPostWhere(currentUserId, myFriendIds, myGroupIds),
      { deletedAt: { not: null } },
      {
        AND: [
          canSeePost,
          {
            type: PostType.shared,
            OR: [
              { parentPostId: null },
              { parentPost: { is: { deletedAt: { not: null } } } },
            ],
          },
        ],
      },
    ],
  };
};

export class SavedPostsRepository {
  /**
   * Idempotently saves a post for a user, handling concurrent P2002 unique constraint races.
   */
  async save(
    userId: number,
    postId: number,
  ): Promise<{
    savedPost: { id: number; userId: number; postId: number; createdAt: Date };
    created: boolean;
  }> {
    const existing = await prisma.savedPosts.findUnique({
      where: { userId_postId: { userId, postId } },
    });

    if (existing) {
      return { savedPost: existing, created: false };
    }

    try {
      const savedPost = await prisma.savedPosts.create({
        data: { userId, postId },
      });
      return { savedPost, created: true };
    } catch (error) {
      if ((error as { code?: string })?.code === "P2002") {
        const raceExisting = await prisma.savedPosts.findUnique({
          where: { userId_postId: { userId, postId } },
        });
        if (raceExisting) {
          return { savedPost: raceExisting, created: false };
        }
      }
      throw error;
    }
  }

  /**
   * Idempotently removes a post bookmark for a user.
   */
  async unsave(userId: number, postId: number) {
    return await prisma.savedPosts.deleteMany({
      where: { userId, postId },
    });
  }

  /**
   * Lists visible saved posts for a user ordered by save time descending using SQL push-down and take: limit + 1.
   */
  async listSavedPosts(data: {
    currentUserId: number;
    myGroupIds: number[];
    myFriendIds: number[];
    limit: number;
    cursor?: number;
  }) {
    return await prisma.savedPosts.findMany({
      take: data.limit + 1,
      ...(data.cursor
        ? {
            skip: 1,
            cursor: {
              id: data.cursor,
            },
          }
        : {}),
      where: {
        userId: data.currentUserId,
        post: {
          is: buildListSavedPostsPostWhere(
            data.currentUserId,
            data.myFriendIds,
            data.myGroupIds,
          ),
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        post: {
          include: {
            author: {
              select: publicAuthorSelect,
            },
            images: {
              orderBy: {
                image: {
                  orderIndex: "asc",
                },
              },
              include: {
                image: true,
              },
            },
            group: true,
            sharedFromPost: {
              select: sharedFromPostSelect,
            },
            parentPost: {
              include: {
                author: {
                  select: publicAuthorSelect,
                },
                images: {
                  orderBy: {
                    image: {
                      orderIndex: "asc",
                    },
                  },
                  include: {
                    image: true,
                  },
                },
                group: true,
              },
            },
          },
        },
      },
    });
  }
}

export default SavedPostsRepository;
