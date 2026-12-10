import prisma from "../config/prisma-client.config";

export enum PostType {
  normal = "normal",
  shared = "shared",
}

export enum PostStatus {
  approved = "approved",
  pending = "pending",
  rejected = "rejected",
}
// أنواع البيانات المدخلة للـ Repository (DTO / Types)
interface CreatePostDTO {
  content?: string;
  userId: number;
  groupId?: number | null;
  status?: PostStatus;
  isPrivate?: boolean;
  images?: {
    publicId: string;
    fileName: string;
    filePath: string;
    orderIndex: number;
  }[];
}

export interface SharePostNode {
  id: number;
  userId: number;
  type: string;
  status: string;
  deletedAt: Date | null;
  isPrivate: boolean;
  groupId: number | null;
  parentPostId: number | null;
  sharedFromPostId: number | null;
  author: {
    profile: { isPrivate: boolean } | null;
  };
  group: { isPrivate: boolean } | null;
}

export interface ShareSourcePost extends SharePostNode {
  parentPost: SharePostNode | null;
  sharedFromPost: SharePostNode | null;
}

const sharePostNodeSelect = {
  id: true,
  userId: true,
  type: true,
  status: true,
  deletedAt: true,
  isPrivate: true,
  groupId: true,
  parentPostId: true,
  sharedFromPostId: true,
  author: {
    select: {
      profile: { select: { isPrivate: true } },
    },
  },
  group: { select: { isPrivate: true } },
} as const;

export const publicAuthorSelect = {
  id: true,
  name: true,
  username: true,
  publicId: true,
  image: { select: { filePath: true } },
} as const;

export const sharedFromPostSelect = {
  id: true,
  userId: true,
  commentOnPost: true,
  createdAt: true,
  deletedAt: true,
  author: {
    select: publicAuthorSelect,
  },
  group: {
    select: {
      id: true,
      name: true,
      isPrivate: true,
    },
  },
} as const;

interface UpdatePostDTO {
  content?: string;
  isPrivate?: boolean;
  imageIds?: number[];
  newImages?: {
    publicId: string;
    fileName: string;
    filePath: string;
  }[];
}

export class PostRepository {
  async create(data: CreatePostDTO) {
    // 1. بناء كائن البيانات الأساسي للبوست
    const postData: any = {
      content: data.content,
      userId: data.userId,
      groupId: data.groupId || null,
      status: data.status || PostStatus.approved,
      isPrivate: data.isPrivate ?? false,
    };

    // 2. الفحص الذكي: لو الـ Controller بعت صور، ضيف علاقة الإنشاء المتداخلة
    if (data.images && data.images.length > 0) {
      postData.images = {
        create: data.images.map((img) => ({
          image: {
            create: {
              publicId: img.publicId,
              fileName: img.fileName,
              filePath: img.filePath,
              orderIndex: img.orderIndex,
            },
          },
        })),
      };
    }

    // 3. تنفيذ أمر الإنشاء في Prisma بكائن البيانات الديناميكي
    return await prisma.post.create({
      data: postData,
      include: {
        images: {
          include: {
            image: true,
          },
        },
      },
    });
  }

  async findShareSourcePost(postId: number): Promise<ShareSourcePost | null> {
    return prisma.post.findUnique({
      where: { id: postId },
      select: {
        ...sharePostNodeSelect,
        parentPost: { select: sharePostNodeSelect },
        sharedFromPost: { select: sharePostNodeSelect },
      },
    });
  }

  async createShareAndIncrementRoot(data: {
    userId: number;
    groupId: number | null;
    status: PostStatus;
    parentPostId: number;
    sharedFromPostId: number | null;
    commentOnPost?: string;
  }) {
    return prisma.$transaction(async (transaction) => {
      const share = await transaction.post.create({
        data: {
          userId: data.userId,
          groupId: data.groupId,
          status: data.status,
          type: PostType.shared,
          parentPostId: data.parentPostId,
          sharedFromPostId: data.sharedFromPostId,
          commentOnPost: data.commentOnPost,
        },
      });

      await transaction.post.update({
        where: { id: data.parentPostId },
        data: { shareCount: { increment: 1 } },
      });

      return share;
    });
  }

  async feed(data: {
    currentUserId: number;
    myGroupIds: number[];
    myFriendIds: number[];
    limit: number;
    cursor?: number;
  }) {
    return await prisma.post.findMany({
      take: data.limit,

      // --- 2. لو الفرونت إند باعت cursor، ابدأ يجيب من بعده ---
      ...(data.cursor
        ? {
            skip: 1, // بتتخطى البوست اللي هو الـ cursor نفسه عشان ما يتكررش
            cursor: {
              id: data.cursor,
            },
          }
        : {}),
      where: {
        deletedAt: null,
        status: PostStatus.approved,
        OR: [
          {
            userId: data.currentUserId,
            OR: [
              { groupId: null },
              { group: { isPrivate: false } },
            ],
          },
          {
            groupId: {
              in: data.myGroupIds,
            },
          },
          {
            userId: {
              in: data.myFriendIds,
            },
            isPrivate: false,
            OR: [
              { groupId: null },
              { group: { isPrivate: false } },
            ],
          },
        ],
      },

      orderBy: {
        createdAt: "desc",
      },

      include: {
        author: {
          select: publicAuthorSelect,
        },
        images: {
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
              include: {
                image: true,
              },
            },
            group: true,
          },
        },
      },
    });
  }

  async userTimeline(data: {
    targetUserId: number;
    includePrivatePosts: boolean;
    limit: number;
    cursor?: number;
  }) {
    return await prisma.post.findMany({
      take: data.limit,
      ...(data.cursor
        ? {
            skip: 1,
            cursor: {
              id: data.cursor,
            },
          }
        : {}),
      where: {
        userId: data.targetUserId,
        groupId: null,
        deletedAt: null,
        status: PostStatus.approved,
        ...(data.includePrivatePosts ? {} : { isPrivate: false }),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        author: {
          select: publicAuthorSelect,
        },
        images: {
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
              include: {
                image: true,
              },
            },
            group: true,
          },
        },
      },
    });
  }

  async postDetailsById(data: { postId: number }) {
    return await prisma.post.findUnique({
      where: {
        id: data.postId,
      },
      include: {
        author: {
          select: publicAuthorSelect,
        },
        images: {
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
              include: {
                image: true,
              },
            },
            group: true,
          },
        },
      },
    });
  }

  async postById(data: { postId: number }) {
    return await prisma.post.findUnique({
      where: {
        id: data.postId,
      },
      include: {}
    });
  }

  async findPostAccessData(postId: number) {
    return await prisma.post.findUnique({
      where: {
        id: postId,
      },
      select: {
        id: true,
        userId: true,
        isPrivate: true,
        deletedAt: true,
        status: true,
        author: {
          select: {
            id: true,
            profile: {
              select: {
                isPrivate: true,
              },
            },
          },
        },
        group: {
          select: {
            id: true,
            isPrivate: true,
          },
        },
        parentPostId: true,
      },
    });
  }

  async updateContent(postId: number, content:string) {
    return await prisma.post.update({
      where: {
        id: postId,
      },
      data: {
        content: content,
      },
    });
  }

  async updateShareComment(postId: number, commentOnPost: string | null) {
    return await prisma.post.update({
      where: {
        id: postId,
      },
      data: {
        commentOnPost,
      },
    });
  }

  async updateSharePost(
    postId: number,
    data: { commentOnPost?: string | null; isPrivate?: boolean },
  ) {
    const updateData: { commentOnPost?: string | null; isPrivate?: boolean } = {};
    if (data.commentOnPost !== undefined) {
      updateData.commentOnPost = data.commentOnPost;
    }
    if (data.isPrivate !== undefined) {
      updateData.isPrivate = data.isPrivate;
    }

    return await prisma.post.update({
      where: {
        id: postId,
      },
      data: updateData,
    });
  }

  async update(postId: number, data: UpdatePostDTO) {
    return await prisma.$transaction(async (transaction) => {
      let deletedImagePaths: string[] = [];
      const postImages = await transaction.postImage.findMany({
        where: { postId },
        orderBy: {
          image: {
            orderIndex: "asc",
          },
        },
        include: { image: true },
      });

      const retainedImageIds = data.imageIds ?? postImages.map(({ imageId }) => imageId);
      const removedImageIds = postImages
        .filter(({ imageId }) => !retainedImageIds.includes(imageId))
        .map(({ imageId }) => imageId);

      if (data.imageIds !== undefined) {
        await transaction.postImage.deleteMany({
          where: {
            postId,
            imageId: { in: removedImageIds },
          },
        });

      }

      if (data.imageIds !== undefined || data.newImages?.length) {
        await Promise.all(
          retainedImageIds.map((imageId, orderIndex) =>
            transaction.image.updateMany({
              where: {
                id: imageId,
                post: { some: { postId } },
              },
              data: { orderIndex },
            }),
          ),
        );
      }

      if (data.newImages && data.newImages.length > 0) {
        await Promise.all(
          data.newImages.map((image, index) =>
            transaction.postImage.create({
              data: {
                post: {
                  connect: { id: postId },
                },
                image: {
                  create: {
                    publicId: image.publicId,
                    fileName: image.fileName,
                    filePath: image.filePath,
                    orderIndex: retainedImageIds.length + index,
                  },
                },
              },
            }),
          ),
        );
      }

      if (removedImageIds.length > 0) {
        const unusedImages = await transaction.image.findMany({
          where: {
            id: { in: removedImageIds },
            post: { none: {} },
            user: null,
            coverGroup: null,
            imageInComment: { none: {} },
          },
          select: { id: true, filePath: true },
        });

        if (unusedImages.length > 0) {
          deletedImagePaths = unusedImages.map((image) => image.filePath);
          await transaction.image.deleteMany({
            where: { id: { in: unusedImages.map((image) => image.id) } },
          });
        }
      }

      const postUpdateData: { content?: string; isPrivate?: boolean } = {};
      if (data.content !== undefined) {
        postUpdateData.content = data.content;
      }
      if (data.isPrivate !== undefined) {
        postUpdateData.isPrivate = data.isPrivate;
      }

      if (Object.keys(postUpdateData).length > 0) {
        await transaction.post.update({
          where: { id: postId },
          data: postUpdateData,
        });
      }

      const post = await transaction.post.findUnique({
        where: { id: postId },
        include: {
          images: {
            orderBy: {
              image: {
                orderIndex: "asc",
              },
            },
            include: { image: true },
          },
        },
      });

      return { post, deletedImagePaths };
    });
  }
  async findGroupPostForReview(postId: number) {
    return prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        groupId: true,
        status: true,
        deletedAt: true,
      },
    });
  }
  async updatePendingGroupPostStatus(data: {
    postId: number;
    groupId: number;
    actorId: number;
    status: PostStatus.approved | PostStatus.rejected;
  }) {
    return prisma.$transaction(async (transaction) => {
      const updated = await transaction.post.updateMany({
        where: {
          id: data.postId,
          groupId: data.groupId,
          status: PostStatus.pending,
          deletedAt: null,
        },
        data:
          data.status === PostStatus.approved
            ? {
                status: data.status,
                approvedById: data.actorId,
                approvedAt: new Date(),
              }
            : {
                status: data.status,
                approvedById: null,
                approvedAt: null,
              },
      });

      if (updated.count === 0) {
        return null;
      }

      return transaction.post.findUnique({
        where: { id: data.postId },
        select: {
          id: true,
          groupId: true,
          userId: true,
          status: true,
          approvedById: true,
          approvedAt: true,
          updatedAt: true,
        },
      });
    });
  }
  async softDelete(postId: number) {
    return await prisma.post.update({
      where: {
        id: postId,
      },
      data: {
        deletedAt: new Date(),
      },
    });
  }
}

export default PostRepository;
