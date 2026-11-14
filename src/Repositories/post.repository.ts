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
  images?: {
    publicId: string;
    fileName: string;
    filePath: string;
    orderIndex: number;
  }[];
}

interface UpdatePostDTO {
  content?: string;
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

  async createSharedPost(data: {
    userId: number;
    parentPostId: number;
    commentOnPost: string;
    groupId?: number;
  }) {
    return await prisma.post.create({
      data: {
        userId: data.userId,
        parentPostId: data.parentPostId,
        commentOnPost: data.commentOnPost,
        groupId: data.groupId,
        type: PostType.shared,
      },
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
          },
        ],
      },

      orderBy: {
        createdAt: "desc",
      },

      include: {
        author: true,
        images: {
          include: {
            image: true,
          },
        },
        group: true,
        parentPost: {
          include: {
            author: true,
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
        author: true,
        images: {
          include: {
            image: true,
          },
        },
        group: true,
        parentPost: {
          include: {
            author: true,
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
            isPrivate: true,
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

      if (data.content !== undefined) {
        await transaction.post.update({
          where: { id: postId },
          data: { content: data.content },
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
