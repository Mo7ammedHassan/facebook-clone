# توثيق وإصلاح الثغرات الأمنية الحرجة (Critical Security Fixes)

هذا الملف مرجع تعليمي كامل يوثّق **الـ 5 ثغرات الحرجة** التي تم اكتشافها وإصلاحها في مشروع `facebook-clone`، مع الكود الكامل قبل الإصلاح، والشرح البسيط والتقني، وشرح كل دالة مرتبطة وكيف تعمل بالكامل، ثم الكود الكامل بعد الإصلاح ولماذا نجح الحل.

---

## الثغرة الأولى: تسريب `password` وبيانات المستخدم الحساسة في `GET /post/feed` و`GET /post/:postId`

- **الملف المتأثر الرئيسي:** [post.repository.ts](file:///c:/projects/facebook-clone/src/Repositories/post.repository.ts)
- **الدوال المستدعية:** [feed/service.ts](file:///c:/projects/facebook-clone/src/apis/posts/feed/service.ts) و[get-post-by-Id/service.ts](file:///c:/projects/facebook-clone/src/apis/posts/get-post-by-Id/service.ts)

### 1. الكود الكامل قبل الإصلاح (الكود الذي كان يحتوي على المشكلة)

```ts
// في src/Repositories/post.repository.ts (قبل الإصلاح)
const sharedFromPostSelect = {
  id: true,
  userId: true,
  commentOnPost: true,
  createdAt: true,
  deletedAt: true,
  author: {
    select: {
      id: true,
      name: true,
      username: true,
      publicId: true,
      image: { select: { filePath: true } },
    },
  },
  group: {
    select: {
      id: true,
      name: true,
      isPrivate: true,
    },
  },
} as const;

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
        sharedFromPost: {
          select: sharedFromPostSelect,
        },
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
        sharedFromPost: {
          select: sharedFromPostSelect,
        },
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
```

### 2. شرح المشكلة بشكل بسيط
تخيّل أنك تطلب بطاقة تعريف عامة لصاحب المنشور (اسمه وصورته)، لكن أمين الأرشيف يسلّمك **الملف الشخصي الكامل من الدرج** بما فيه كلمة المرور المشفرة، وبريده الإلكتروني، وصلاحياته، وحالة حسابه — ثم تُرسل كل هذا مباشرة إلى متصفح أي مستخدم يشاهد المنشور.

### 3. الشرح التقني الدقيق
في Prisma ORM، كتابة `author: true` داخل `include` تعني حرفياً: **أحضر جميع الأعمدة (Scalar Fields) من جدول `User`**.
وبالرجوع إلى نموذج `User` في `prisma/schema.prisma`، فإن الأعمدة تشمل:
`id`, `publicId`, `username`, `name`, `email`, `password`, `isBlocked`, `role`, `isEmailVerified`, `isPrivate`, `createdAt`, `updatedAt`, `deletedAt`.
ولأن `feedService` و`getPostByIdService` ترجعان النتيجة القادمة من `PostRepository` مباشرة في الـ JSON response دون تصفية للحقول، فإن استجابة `GET /post/feed` و`GET /post/:postId` كانت تضم حقل `password` (الـ bcrypt hash) و`email` و`role` لكل كاتب منشور ولكل كاتب `parentPost`.

### 4. الدوال المرتبطة: ماذا تفعل وكيف تعمل؟ (مع كودها الكامل)

#### أ) دالة `feedService` في [feed/service.ts](file:///c:/projects/facebook-clone/src/apis/posts/feed/service.ts)
- **ماذا تفعل؟** تجلب منشورات الصفحة الرئيسية (Feed) للمستخدم الحالي وتمرّرها على فلتر الخصوصية.
- **كيف تعمل؟**
  1. تستدعي `groupRepo.getMyGroupIds(currentUserId)` و`friendRepo.getMyFriendsIds(currentUserId)` بالتوازي عبر `Promise.all` لمعرفة الجروبات النشطة والأصدقاء المقبولين.
  2. تستدعي `postRepo.feed(...)` لجلب أحدث المنشورات المعتمدة وغير المحذوفة.
  3. تمرّر النتيجة على `filterFeed(...)` ثم تُرجع المصفوفة كما هي للـ controller الذي يرسلها مباشرة في الـ HTTP response.
```ts
const feedService = async (currentUserId: number, limit: number=10, cursor?: number) => {
  const [myGroupIds, myFriendIds] = await Promise.all([
    groupRepo.getMyGroupIds(currentUserId),
    friendRepo.getMyFriendsIds(currentUserId),
  ]);
  const posts = await postRepo.feed({ currentUserId, myGroupIds, myFriendIds , limit, cursor });
  if (!posts) return [];
  return filterFeed(posts, currentUserId, myFriendIds, myGroupIds);
};
```

#### ب) دالة `getPostByIdService` في [get-post-by-Id/service.ts](file:///c:/projects/facebook-clone/src/apis/posts/get-post-by-Id/service.ts)
- **ماذا تفعل؟** تجلب تفاصيل منشور واحد بعد التحقق من وجوده وصلاحية المستخدم لرؤيته.
- **كيف تعمل؟**
  1. تطلب المنشور كاملاً عبر `postRepo.postDetailsById({ postId })`.
  2. إذا لم يكن موجوداً أو كان محذوفاً (`post.deletedAt !== null`) ترمي خطأ `404`.
  3. تستدعي `canViewPost(currentUserId, post.id)` للتحقق من قواعد الخصوصية (حالة المراجعة، خصوصية الكاتب، خصوصية الجروب، وصلاحية المنشور الأصلي عند المشاركة).
  4. إن سُمح بالعرض، تُرجع كائن `post` كما عاد من `postDetailsById` مباشرة في الـ response.
```ts
const getPostByIdService = async (currentUserId: number, postId: number) => {
  const post = await postRepo.postDetailsById({ postId });

  if (!post || post.deletedAt) {
    throw new AppError("Post not found or deleted", 404);
  }

  if (await canViewPost(currentUserId, post.id)) {
    return post;
  } else {
    throw new AppError("You can't view this post", 403);
  }
};
```

#### ج) الثابت `publicAuthorSelect` (أُضيف عند الإصلاح)
- **ماذا يفعل؟** يحدّد قائمة بيضاء (Allowlist) للحقول العامة الآمنة التي يجوز إرجاعها عن كاتب أي منشور.
- **كيف يعمل؟** يُمرّر لـ Prisma داخل `author: { select: publicAuthorSelect }` ليُجبر الاستعلام SQL نفسه (`SELECT ... FROM "User"`) على جلب `id`, `name`, `username`, `publicId`, و`image.filePath` فقط.

### 5. النتائج والأثر الأمني (ماذا يحدث لو لم تُصلَح؟)
- كشف البريد الإلكتروني الخاص للمستخدمين (`email`) مما يسهل هجمات التصيّد (Phishing) واختراق الحسابات.
- كشف `password` hash لكل مستخدم يظهر منشوره، مما يسمح لأي مهاجم بأخذ الـ hash وعمل offline brute-force لكلمات المرور الضعيفة.
- كشف `role` و`isBlocked` ومعلومات داخلية تساعد المهاجم في استهداف حسابات الـ admins.

### لماذا كان هذا الكود ثغرة؟ وسيناريو الاستغلال عملياً (قبل مقابل بعد الإصلاح)

- **لماذا هذا الشكل يعتبر ثغرة؟**
  في الأمان البرمجي يوجد مبدأ اسمه **Data Minimization / Least Privilege**: الـ API يرجّع فقط الحقول التي يحتاجها الفرونت إند للعرض. كتابة `author: true` في Prisma تجعل الـ ORM يسحب **كل أعمدة الجدول** تلقائياً؛ وبالتالي أي عمود حساس في جدول `User` (`password`, `email`, `role`) يُرسل في الـ JSON لأي مستخدم يقرأ البوست.
- **كيف يستغلها المهاجم عملياً؟ (بدون أي أدوات اختراق معقدة — فقط بالمتصفح أو Postman):**
  1. المهاجم ينشئ حساباً عادياً ويسجّل الدخول، ثم يضيف صديقاً أو يفتح أي منشور عام.
  2. يطلب `GET /post/feed` أو `GET /post/15` في الـ Network Tab أو Postman.
  3. **قبل الإصلاح (ما يراه المهاجم في الـ Response):**
     ```json
     {
       "id": 15,
       "content": "Hello",
       "author": {
         "id": 7,
         "name": "Ahmed",
         "email": "ahmed.admin@company.com",
         "password": "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy",
         "role": "admin",
         "isBlocked": false
       }
     }
     ```
  4. يأخذ المهاجم قيمة `email` و`password` hash، ويعرف أن `role: "admin"`، ثم يجرب تخمين كلمة المرور على جهازه (Offline Cracking) بدون أي قيود أو Rate Limit من سيرفرك! وإذا كانت كلمة مرور الأدمن ضعيفة (مثل `123456` أو اسم مألوف)، يدخل حسابه مباشرة كأدمن.
- **بعد الإصلاح (ما يراه لنفس الطلب `GET /post/15`):**
  ```json
  {
    "id": 15,
    "content": "Hello",
    "author": {
      "id": 7,
      "name": "Ahmed",
      "username": "ahmed-a1b2c3",
      "publicId": "a1b2c3",
      "image": null
    }
  }
  ```
  لا يوجد `email` ولا `password` ولا `role` — السيرفر نفسه لم يقرأهم من قاعدة البيانات أصلاً.

### 6. الكود الكامل بعد الإصلاح

```ts
// في src/Repositories/post.repository.ts (بعد الإصلاح)
const publicAuthorSelect = {
  id: true,
  name: true,
  username: true,
  publicId: true,
  image: { select: { filePath: true } },
} as const;

const sharedFromPostSelect = {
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
```

```ts
// داخل PostRepository.feed و PostRepository.postDetailsById (بعد الإصلاح)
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
```

### 7. لماذا يحل هذا الكود المشكلة؟
لأن قاعدة البيانات نفسها لم تعد تقرأ أو تُرجع أعمدة `password` أو `email` أو `role` أو `isBlocked` في استعلامات `feed` و`postDetailsById` (سواء على مستوى المنشور الأساسي أو `parentPost` أو `sharedFromPost`). حتى لو أضيف عمود حساس جديد مستقبلاً في جدول `User`، فلن يتسرّب تلقائياً لأننا نستخدم **Allowlist (`select`)** بدلاً من جلب كل الحقول (`author: true`).

---

## الثغرة الثانية: تجاوز صلاحيات الجروبات والـ Moderation عبر `POST /post/create`

- **الملفات المتأثرة:** [create-post/controller.ts](file:///c:/projects/facebook-clone/src/apis/posts/create-post/controller.ts) و[create-post/service.ts](file:///c:/projects/facebook-clone/src/apis/posts/create-post/service.ts)
- **الدوال المرجعية المرتبطة:** `resolveGroupPostStatus` في [group/posts/create-post/service.ts](file:///c:/projects/facebook-clone/src/apis/group/posts/create-post/service.ts) و`PostRepository.create` في [post.repository.ts](file:///c:/projects/facebook-clone/src/Repositories/post.repository.ts)

### 1. الكود الكامل قبل الإصلاح (الكود الذي كان يحتوي على المشكلة)

```ts
// src/apis/posts/create-post/controller.ts (قبل الإصلاح)
import { CreatePostDTO } from "./types";
import { Request, Response } from "express";
import { catchError } from "../../../utils/catch-error";
import createPostService from "./service";
import { randomBytes } from "node:crypto";

const createPostController = catchError(
  async (req: Request<{}, {}, CreatePostDTO>, res: Response) => {
    const userId = req.user.id;
    const { content, groupId } = req.body;

    const files = req.files as any;
    let images;
    if (files && files.length > 0) {
      images = files.map((file: any, index:number) => ({
        publicId: `local-${Date.now()}-${randomBytes(8).toString("hex")}`,
        fileName: file.originalname,
        filePath: file.path,
        orderIndex: index,
      }));
    }
    const postData: CreatePostDTO = {
      userId,
      content: content || undefined,
      groupId: groupId ? Number(groupId) : null,
      images,
    };
    const newPost = await createPostService(postData);

    res.status(201).json({
      success: true,
      message: "Post created successfully",
      data: newPost,
    });
  },
);

export default createPostController;
```

```ts
// src/apis/posts/create-post/service.ts (قبل الإصلاح)
import PostRepository from "../../../Repositories/post.repository";
import { CreatePostDTO } from "./types";

const postRepo = new PostRepository();

const createPostService = async (data: CreatePostDTO) => {
  const post = await postRepo.create(data);
  return post;
};

export default createPostService;
```

### 2. شرح المشكلة بشكل بسيط
تخيّل أن النادي له بوابة رسمية عليها حارس يتأكد أنك عضو وأن الأدمن وافق على منشورك (`/group/:groupId/posts/create`)، لكن يوجد باب خلفي مفتوح (`/post/create`) يسمح لك بكتابة رقم النادي على الورقة فتُعلّق الورقة فوراً داخل النادي وبختم "موافق عليه" بدون سؤال الحارس أصلاً!

### 3. الشرح التقني الدقيق
عند إرسال طلب `POST /post/create`:
1. كان `createPostController` يقرأ `groupId` من `req.body` ويحوّله بـ `Number(groupId)` دون التحقق من أنه رقم صحيح موجب (`NaN` مثلاً لو أُرسلت قيمة غير رقمية يتحول أو يمرّر).
2. `createPostService` في `src/apis/posts/create-post/service.ts` لم يكن يستدعي `resolveGroupPostStatus` مطلقاً، بل يمرّر `data` مباشرة إلى `postRepo.create(data)`.
3. دالة `postRepo.create` تضع `status: data.status || PostStatus.approved` افتراضياً؛ وبالتالي أي منشور يُنشأ عبر هذا المسار وفيه `groupId` يتم حفظه فوراً بحالة `approved` حتى لو لم يكن المستخدم عضواً في جروب خاص أو كان الجروب يفرض مراجعة المنشورات (`canAnyOneWritePost: false`).

### 4. الدوال المرتبطة: ماذا تفعل وكيف تعمل؟ (مع كودها الكامل)

#### أ) دالة `resolveGroupPostStatus` في [group/posts/create-post/service.ts](file:///c:/projects/facebook-clone/src/apis/group/posts/create-post/service.ts)
- **ماذا تفعل؟** تحسب الحالة المسموحة للمنشور داخل جروب معين بناءً على وجود الجروب ودور المستخدم وإعدادات الجروب، وترفض النشر إن كان غير مسموح.
- **كيف تعمل؟**
  1. تجلب عضوية المستخدم (`groupRepo.getMember`) وبيانات الجروب (`groupRepo.getGroup`) بالتوازي.
  2. إن لم يوجد الجروب ترمي `404`.
  3. إن كان المستخدم عضواً: إن كان `owner` أو `admin` تُرجع `approved`؛ وإن كان عضواً عادياً فترجع `approved` إذا كان `canAnyOneWritePost` مفعلاً وإلا `pending`.
  4. إن لم يكن عضواً: إن كان الجروب خاصاً (`isPrivate`) أو لا يسمح بالنشر للجميع (`!canAnyOneWritePost`) ترمي `403`؛ وإلا تسمح بمنشور `pending` فقط.
```ts
export const resolveGroupPostStatus = async (groupId: number, userId: number) => {
  const [member, group] = await Promise.all([
    groupRepo.getMember(groupId, userId),
    groupRepo.getGroup(groupId),
  ]);
  if (!group) {
    throw new AppError("Group not found", 404);
  }

  if (member) {
    const status =
      member.role === GroupRole.owner || member.role === GroupRole.admin
        ? PostStatus.approved
        : group.canAnyOneWritePost
          ? PostStatus.approved
          : PostStatus.pending;

    return status;
  }

  if (group.isPrivate || !group.canAnyOneWritePost) {
    throw new AppError("You are not allowed to post in this group", 403);
  }

  return PostStatus.pending;
};
```

#### ب) دالة `PostRepository.create` في [post.repository.ts](file:///c:/projects/facebook-clone/src/Repositories/post.repository.ts)
- **ماذا تفعل؟** تنشئ صف المنشور في جدول `Post` مع إنشاء صور `PostImage` و`Image` المرتبطة به في عملية واحدة.
- **كيف تعمل؟** تبني `postData` بالحقول الصريحة (`content`, `userId`, `groupId`, `status`) وتضيف علاقات `images.create` عند وجود صور، ثم تنفّذ `prisma.post.create`.
```ts
  async create(data: CreatePostDTO) {
    const postData: any = {
      content: data.content,
      userId: data.userId,
      groupId: data.groupId || null,
      status: data.status || PostStatus.approved,
    };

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
```

#### ج) دالة `cleanupUploadedFiles` (أُضيفت عند الإصلاح)
- **ماذا تفعل؟** تحذف ملفات الصور التي رفعها Multer إلى مجلد `uploads/` إذا فشل التحقق أو فشلت صلاحيات الجروب أو قاعدة البيانات.
- **كيف تعمل؟** تمرّ على مصفوفة `images` وتنفّذ `rm(image.filePath, { force: true })` بالتوازي حتى لا تبقى ملفات يتيمة على القرص عند رفض الطلب.

### 5. النتائج والأثر الأمني (ماذا يحدث لو لم تُصلَح؟)
- يستطيع أي مستخدم (حتى غير عضو) النشر مباشرة داخل **جروبات خاصة**، وتظهر منشوراته فوراً كـ `approved` لجميع الأعضاء.
- يستطيع أي عضو عادي في جروب خاضع للمراجعة (`canAnyOneWritePost: false`) تجاوز طابور المراجعة (`pending`) ونشر محتوى غير مرغوب أو مسيء فوراً.

### لماذا كان هذا الكود ثغرة؟ وسيناريو الاستغلال عملياً (قبل مقابل بعد الإصلاح)

- **لماذا هذا الشكل يعتبر ثغرة؟**
  هذا نمط شهير اسمه **Alternate Path Bypass (تجاوز الصلاحيات عبر مسار بديل)**: عندك مساران يكتبان في نفس جدول `Post` مع إمكانية تمرير `groupId`؛ المسار الأول (`POST /group/:groupId/posts/create`) يتحقق من عضوية الجروب والموافقة، بينما المسار الثاني (`POST /post/create`) كان يقبل `groupId` في الـ `body` ويدخله للقاعدة مباشرة بـ `status: "approved"`!
- **كيف يستغلها المهاجم عملياً؟**
  افترض أن جروب رقم `10` هو **جروب خاص** (`isPrivate: true`)، والمهاجم (`userId: 4`) **ليس عضواً فيه** (أو جروب عام لكن لا يسمح بالنشر المباشر `canAnyOneWritePost: false`).
  1. لو جرّب المهاجم الطريق الطبيعي `POST /group/10/posts/create`، ترفضه دالة `resolveGroupPostStatus(10, 4)` بـ `403 Forbidden`.
  2. فيغيّر الـ endpoint فقط ويرسل نفس البيانات إلى `POST /post/create`:
     ```http
     POST /post/create
     Authorization: Bearer <token_user_4>
     Content-Type: application/json

     {
       "content": "إعلان مزيف أو رابط احتيالي",
       "groupId": 10
     }
     ```
  3. **قبل الإصلاح:** `createPostController` يضع `groupId: 10`، و`createPostService` يستدعي `postRepo.create` مباشرة دون فحص الجروب، فيضع Prisma قيمة `status: "approved"` تلقائياً — فينجح الطلب بـ `201 Created` ويظهر منشور المهاجم فوراً داخل الجروب الخاص!
  4. **بعد الإصلاح:** عند استلام `groupId: 10` في `POST /post/create`، ينادي `createPostService` دالة `resolveGroupPostStatus(10, 4)`؛ فيُرفض غير العضو فوراً بـ `403` (وتُحذف أي صور مرفوعة)، ولو كان عضواً في جروب خاضع للمراجعة يُحفظ منشوره كـ `pending` فقط.

### 6. الكود الكامل بعد الإصلاح

```ts
// src/apis/posts/create-post/controller.ts (بعد الإصلاح)
import { CreatePostDTO } from "./types";
import { Request, Response } from "express";
import { rm } from "node:fs/promises";
import { catchError } from "../../../utils/catch-error";
import createPostService from "./service";
import { randomBytes } from "node:crypto";

const createPostController = catchError(
  async (req: Request<{}, {}, CreatePostDTO>, res: Response) => {
    const userId = req.user.id;
    const { content, groupId } = req.body;
    const files = req.files as Express.Multer.File[] | undefined;

    let parsedGroupId: number | null = null;
    if (groupId !== undefined && groupId !== null && String(groupId).trim() !== "") {
      parsedGroupId = Number(groupId);
      if (!Number.isInteger(parsedGroupId) || parsedGroupId <= 0) {
        if (files && files.length > 0) {
          await Promise.all(
            files.map((file) => rm(file.path, { force: true })),
          );
        }
        return res.status(400).json({
          success: false,
          message: "A valid group ID is required",
        });
      }
    }

    let images;
    if (files && files.length > 0) {
      images = files.map((file, index: number) => ({
        publicId: `local-${Date.now()}-${randomBytes(8).toString("hex")}`,
        fileName: file.originalname,
        filePath: file.path,
        orderIndex: index,
      }));
    }
    const postData: CreatePostDTO = {
      userId,
      content: content || undefined,
      groupId: parsedGroupId,
      images,
    };
    const newPost = await createPostService(postData);

    res.status(201).json({
      success: true,
      message: "Post created successfully",
      data: newPost,
    });
  },
);

export default createPostController;
```

```ts
// src/apis/posts/create-post/service.ts (بعد الإصلاح)
import { rm } from "node:fs/promises";
import PostRepository, { PostStatus } from "../../../Repositories/post.repository";
import { resolveGroupPostStatus } from "../../group/posts/create-post/service";
import { CreatePostDTO } from "./types";

const postRepo = new PostRepository();

const cleanupUploadedFiles = async (images?: { filePath: string }[]) => {
  if (!images || images.length === 0) return;
  await Promise.all(
    images.map((image) => rm(image.filePath, { force: true })),
  );
};

const createPostService = async (data: CreatePostDTO) => {
  let status: PostStatus = PostStatus.approved;

  if (data.groupId != null) {
    try {
      status = await resolveGroupPostStatus(data.groupId, data.userId);
    } catch (error) {
      await cleanupUploadedFiles(data.images);
      throw error;
    }
  }

  try {
    return await postRepo.create({ ...data, status });
  } catch (error) {
    await cleanupUploadedFiles(data.images);
    throw error;
  }
};

export default createPostService;
```

### 7. لماذا يحل هذا الكود المشكلة؟
1. في الـ Controller، أي `groupId` غير صالح (مثل نص أو رقم سالب أو صفر) يُرفض فوراً بـ `400` مع حذف أي صور رُفعت في الطلب.
2. في `createPostService`، بمجرد وجود `groupId` يتم إجبار الطلب على المرور عبر `resolveGroupPostStatus(data.groupId, data.userId)` نفسها المستخدمة في مسار الجروب الرسمي؛ فيُرفض غير المسموح له بـ `403`، وتُحسب `status` الصحيحة (`approved` أو `pending`)، مع تنظيف الصور المرفوعة تلقائياً عند أي خطأ.

---

## الثغرة الثالثة: تسريب منشورات الجروبات الخاصة في الـ Feed (`GET /post/feed`)

- **الملفات المتأثرة:** [post.repository.ts](file:///c:/projects/facebook-clone/src/Repositories/post.repository.ts) و[filter-feed.ts](file:///c:/projects/facebook-clone/src/apis/posts/feed/filter-feed.ts)

### 1. الكود الكامل قبل الإصلاح (الكود الذي كان يحتوي على المشكلة)

```ts
// شرط OR داخل PostRepository.feed (قبل الإصلاح)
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
```

```ts
// src/apis/posts/feed/filter-feed.ts (قبل الإصلاح)
const filterFeed = (posts: any[], currentUserId: number, myFriendIds: number[], myGroupIds: number[]) => {
   return posts.filter((post : any) => {
      // this post is not shared
      if(post.type!=="shared"&&post.parentPostId===null) 
         return true;

      const originalPost =post.parentPost;
      if(!originalPost || originalPost.deletedAt)
         return false;
      // this post is shared by my friend from a private group and i am not a member in the group
      if(originalPost.groupId&&originalPost.group?.isPrivate){
         const amIMember = myGroupIds.includes(originalPost.groupId);
         if(!amIMember) 
         return false;
      }
      // this post is shared by my friend from private user and this user is not friend fot me
      if(originalPost.isPrivate){
        const isOriginalAuthorMyFriend = myFriendIds.includes(originalPost.userId);
        const isMe = originalPost.userId === currentUserId;  
        if(!isOriginalAuthorMyFriend && !isMe){
           return false;
        }
      }
      return true;
   });
};

export default filterFeed;
```

### 2. شرح المشكلة بشكل بسيط
تخيّل أن صديقك عضو في مجموعة سرّية (Private Group) وأنت لست عضواً فيها. عند فتح صفحتك الرئيسية، النظام يقول: "أحضر كل منشورات أصدقائي"، ولا يسأل: "هل هذا المنشور مكتوب داخل مجموعة سرّية؟". فكانت منشورات صديقك داخل الجروب الخاص تظهر في الـ Feed عندك!

### 3. الشرح التقني الدقيق
1. في `PostRepository.feed`، جملة `where.OR` احتوت على 3 شروط مستقلة؛ الشرط الثالث `{ userId: { in: data.myFriendIds } }` يجلب **كل** منشورات الأصدقاء المعتمدة سواء كانت على حسابهم الشخصي (`groupId: null`) أو داخل جروب عام أو داخل **جروب خاص**! وكذلك الشرط الأول `userId: data.currentUserId` قد يجلب منشوراً قديماً للمستخدم في جروب خاص غادره لاحقاً (`leavedAt !== null`) لأن `myGroupIds` تضم العضويات النشطة فقط.
2. في `filterFeed`، الفحص كان يطبّق قواعد الخصوصية فقط على `originalPost` للمنشورات المشاركة (`type === "shared"`), أما المنشور العادي (`post.type !== "shared" && post.parentPostId === null`) فكان يرجع `true` فوراً دون فحص هل المنشور نفسه في جروب خاص أم لا.

### 4. الدوال المرتبطة: ماذا تفعل وكيف تعمل؟ (مع كودها الكامل)

#### أ) دالة `PostRepository.feed` في [post.repository.ts](file:///c:/projects/facebook-clone/src/Repositories/post.repository.ts)
- **ماذا تفعل؟** تنفذ استعلام SQL الرئيسي لجلب دفعة (Page) من منشورات الصفحة الرئيسية عبر Cursor Pagination.
- **كيف تعمل؟** تأخذ `currentUserId` و`myGroupIds` (الجروبات التي ما زلت عضواً نشطاً فيها) و`myFriendIds` و`limit` و`cursor`، وتبحث عن المنشورات غير المحذوفة والمعتمدة (`deletedAt: null, status: "approved"`) التي تطابق أحد شروط الظهور في `OR`، مرتبة تنازلياً بـ `createdAt`.

#### ب) دالة `filterFeed` في [filter-feed.ts](file:///c:/projects/facebook-clone/src/apis/posts/feed/filter-feed.ts)
- **ماذا تفعل؟** طبقة حماية وتصفية بعد جلب البيانات من القاعدة (Defense-in-Depth) للتأكد من عدم ظهور منشورات غير مسموح برؤيتها.
- **كيف تعمل؟** تمرّ على كل منشور في المصفوفة، ترفض المنشور إذا كان منشوراً في جروب خاص لست عضواً فيه، وإذا كان منشوراً عادياً غير مشارك تقبله، وإذا كان منشوراً مشاركاً تفحص وجود `parentPost` وعدم حذفه وعضوية جروب الأصل الخاص وصداقة صاحب الأصل الخاص.

### 5. النتائج والأثر الأمني (ماذا يحدث لو لم تُصلَح؟)
- تسرّب محتوى **الجروبات الخاصة** إلى غير الأعضاء بمجرد أن يكون أحد أصدقائهم عضواً في الجروب وكتب منشوراً فيه.
- استمرار ظهور منشورات المستخدم نفسه في جروب خاص في الـ Feed حتى بعد مغادرته الجروب (`leave group`).

### لماذا كان هذا الكود ثغرة؟ وسيناريو الاستغلال عملياً (قبل مقابل بعد الإصلاح)

- **لماذا هذا الشكل يعتبر ثغرة؟**
  لأن استعلام القاعدة ربط بين شرطين بـ `OR`: "منشورات الجروبات التي أنا عضو فيها **أو** منشورات أصدقائي"، دون تقييد منشورات الأصدقاء بألا تكون داخل جروب خاص! ورغم أن `GET /post/:postId` (`canViewPost`) يمنع غير العضو من فتح البوست، كان `GET /post/feed` يسربه له في الصفحة الرئيسية.
- **كيف يستغلها المهاجم عملياً؟**
  افترض أن المستخدم `B` (`userId: 2`) عضو في جروب سرّي للشركة (`groupId: 20, isPrivate: true`)، ونشر بداخله بوستاً عادياً يحتوي على بيانات أو مناقشات خاصة. المهاجم `A` (`userId: 1`) **ليس عضواً في الجروب 20**.
  1. يرسل المهاجم `A` طلب صداقة لـ `B` ويصبحا أصدقاء (`myFriendIds = [2]`, `myGroupIds = []`).
  2. يفتح المهاجم صفحته الرئيسية (`GET /post/feed`).
  3. **قبل الإصلاح:**
     - استعلام `PostRepository.feed` يطابق شرط `{ userId: { in: [2] } }`، فيجلب بوست الجروب الخاص 20.
     - ثم تمرّ النتيجة على `filterFeed` التي ترى أن `post.type !== "shared"` فتُرجع `true` فوراً!
     - النتيجة: يقرأ المهاجم `A` منشورات الجروب الخاص 20 كاملة في الـ Feed دون أن يكون عضواً فيه.
  4. **بعد الإصلاح:**
     - استعلام `PostRepository.feed` يشترط في فرع `myFriendIds` أن يكون `groupId: null` أو `group.isPrivate: false`، فلا يجلب بوست الجروب الخاص من القاعدة أصلاً.
     - وحتى لو وصل بوست من جروب خاص لـ `filterFeed`، ترفضه في أول سطر لأن `20` غير موجود في `myGroupIds`.

### 6. الكود الكامل بعد الإصلاح

```ts
// شرط OR داخل PostRepository.feed (بعد الإصلاح)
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
            OR: [
              { groupId: null },
              { group: { isPrivate: false } },
            ],
          },
        ],
      },
```

```ts
// src/apis/posts/feed/filter-feed.ts (بعد الإصلاح)
const filterFeed = (posts: any[], currentUserId: number, myFriendIds: number[], myGroupIds: number[]) => {
   return posts.filter((post : any) => {
      if (post.groupId && post.group?.isPrivate && !myGroupIds.includes(post.groupId)) {
         return false;
      }

      // this post is not shared
      if(post.type!=="shared"&&post.parentPostId===null) 
         return true;

      const originalPost =post.parentPost;
      if(!originalPost || originalPost.deletedAt)
         return false;
      // this post is shared by my friend from a private group and i am not a member in the group
      if(originalPost.groupId&&originalPost.group?.isPrivate){
         const amIMember = myGroupIds.includes(originalPost.groupId);
         if(!amIMember) 
         return false;
      }
      // this post is shared by my friend from private user and this user is not friend fot me
      if(originalPost.isPrivate){
        const isOriginalAuthorMyFriend = myFriendIds.includes(originalPost.userId);
        const isMe = originalPost.userId === currentUserId;  
        if(!isOriginalAuthorMyFriend && !isMe){
           return false;
        }
      }
      return true;
   });
};

export default filterFeed;
```

### 7. لماذا يحل هذا الكود المشكلة؟
- في قاعدة البيانات (`PostRepository.feed`): فرع `currentUserId` وفرع `myFriendIds` لا يجلبان منشورات الجروبات إلا إذا كان الجروب عاماً (`isPrivate: false`) أو `groupId: null`؛ أما أي جروب خاص فلا يظهر إلا عبر فرع `groupId: { in: data.myGroupIds }` الذي يغطي عضوياتك النشطة فقط — وبالتالي لا يفسد هذا الشرط حجم الصفحة (`limit`) في الـ pagination.
- في `filterFeed`: إضافة فحص `post.groupId && post.group?.isPrivate && !myGroupIds.includes(post.groupId)` في بداية الدالة يوفر خط دفاع ثانياً ضد أي منشور جروب خاص حتى لو استُدعيت `filterFeed` ببيانات قادمة من مصدر آخر.

---

## الثغرة الرابعة: تبديل المعاملات (`userId` مكان `groupId`) وخطأ الاستجابة المزدوجة في `GET /group/:groupId/posts/list`

- **الملف المتأثر:** [list-posts/controller.ts](file:///c:/projects/facebook-clone/src/apis/group/posts/list-posts/controller.ts)
- **الدالة المرتبطة:** [list-posts/service.ts](file:///c:/projects/facebook-clone/src/apis/group/posts/list-posts/service.ts)

### 1. الكود الكامل قبل الإصلاح (الكود الذي كان يحتوي على المشكلة)

```ts
// src/apis/group/posts/list-posts/controller.ts (قبل الإصلاح)
import { catchError } from "../../../../utils/catch-error";
import { Request, Response } from "express";
import listPostsService from "./service";
import { size } from "zod";
import postStatus from "../../../../enums/post-status";
const listPostsController = catchError(async (req: Request, res: Response) => {
  const groupId = +req.params.groupId;
  const userId = +req.user.id;
  const status = req.query.status as postStatus | undefined
  if (!groupId || isNaN(groupId)) {
    return res.status(400).json({
      success: false,
      message: "A valid group ID is required",
    });
  }
  const posts = await listPostsService(userId, groupId, status);
  if (posts.length === 0) {
    res.status(200).json({
      success: true,
      data: [],
    });
  }
  res.status(200).json({
    success: true,
    data: posts,
  });
});

export default listPostsController;
```

### 2. شرح المشكلة بشكل بسيط
الـ Controller كان يسأل الـ Service عن الصلاحيات بوضع **رقم المستخدم مكان رقم الجروب، ورقم الجروب مكان رقم المستخدم**! فلو رقمك `5` وتطلب منشورات جروب `10`، كان النظام يفحص هل المستخدم رقم `10` مشرف في جروب رقم `5`، ثم يعرض لك منشورات جروب رقم `5` بدلاً من جروب `10`!

### 3. الشرح التقني الدقيق
1. توقيع الدالة `listPostsService` (`getPostsUnapprovedService`) هو `(groupId: number, userId: number, status?: postStatus)`، لكن `listPostsController` استدعاها هكذا: `listPostsService(userId, groupId, status)`.
2. بما أن كلاهما `number`، لم يكتشف TypeScript الخطأ!
3. بالإضافة إلى ذلك:
   - لم يكن هناك تحقق من صحة `req.query.status` (فلو أرسل المستخدم قيمة مثل `?status=invalid` كان يمررها لقاعدة البيانات).
   - عند `posts.length === 0` كان الكود ينفذ `res.status(200).json(...)` ثم يكمل بدون `return` فينفّذ `res.status(200).json(...)` مرة ثانية، مما يسبب خطأ Express الشهير `ERR_HTTP_HEADERS_SENT`.
   - كان هناك `import { size } from "zod";` غير مستخدم، و`+req.params.groupId` كان يقبل أرقاماً سالبة مثل `-1`.

### 4. الدوال المرتبطة: ماذا تفعل وكيف تعمل؟ (مع كودها الكامل)

#### أ) دالة `listPostsService` (`getPostsUnapprovedService`) في [list-posts/service.ts](file:///c:/projects/facebook-clone/src/apis/group/posts/list-posts/service.ts)
- **ماذا تفعل؟** تتحقق من وجود الجروب وصلاحية المستخدم لعرض المنشورات المطلوبة (معتمدة، قيد المراجعة، أو مرفوضة) ثم تجلبها من المستودع.
- **كيف تعمل؟**
  1. تستقبل `(groupId, userId, status)` بهذا الترتيب الدقيق.
  2. تجلب عضوية المستخدم في هذا الجروب (`groupRepo.getMember(groupId, userId)`) وبيانات الجروب (`groupRepo.getGroup(groupId)`).
  3. إن لم يوجد الجروب ترمي `404`.
  4. إن كانت الحالة المطلوبة `pending` أو `rejected` تشترط أن يكون المستخدم `owner` أو `admin` وإلا ترمي `403`.
  5. إن كانت الحالة `approved` وكان الجروب خاصاً تشترط أن يكون المستخدم عضواً فيه وإلا ترمي `403`.
  6. أخيراً تستدعي `groupRepo.listPosts(groupId, status)`.
```ts
const getPostsUnapprovedService = async (
  groupId: number,
  userId: number,
  status?: postStatus,
) => {
  const [member, group] = await Promise.all([
    groupRepo.getMember(groupId, userId),
    groupRepo.getGroup(groupId),
  ]);
  status = status ? status : postStatus.approved;

  if (!group) throw new AppError("Group not found", 404);

  if (status === postStatus.pending || status === postStatus.rejected) {
    if (
      !member ||
      (member.role !== GroupRole.owner && member.role !== GroupRole.admin)
    ) {
      throw new AppError(`Unauthorized to view ${status} posts`, 403);
    }
  } else if (group.isPrivate && !member) {
    throw new AppError("You are not a member of this group", 403);
  }

  return await groupRepo.listPosts(groupId, status);
};
```

### 5. النتائج والأثر الأمني (ماذا يحدث لو لم تُصلَح؟)
- **تجاوز صلاحيات قاتل (Broken Access Control):** إذا صدف أنك كنت أدمن في جروب يحمل نفس رقم `userId` الخاص بك (مثلاً أنت أدمن في جروب `5`)، فستتمكن من قراءة منشورات `pending` و`rejected` لجروب `5` لكنك في الحقيقة لو أرسلت `groupId = 10` وكانت علاقة الأدمن بين `group=userId` و`user=groupId` موجودة ستقرأ منشورات جروب آخر بالكامل!
- تعطل السيرفر أو ظهور أخطاء `Cannot set headers after they are sent to the client` عند خلوّ القائمة.

### لماذا كان هذا الكود ثغرة؟ وسيناريو الاستغلال عملياً (قبل مقابل بعد الإصلاح)

- **لماذا هذا الشكل يعتبر ثغرة؟**
  لأن الدالة تأخذ رقمين من نفس النوع `(number, number)` بالترتيب الموضعي؛ فعندما عكس الـ Controller الترتيب إلى `(userId, groupId)` بينما الـ Service تتوقع `(groupId, userId)`، مرّر TypeScript الكود دون أي خطأ، لكن فحص الصلاحيات انقلب تماماً!
- **كيف يستغلها المهاجم عملياً بالأرقام؟**
  افترض أن:
  - المهاجم رقمه `userId = 5` (و**ليس عضواً** في الجروب الخاص رقم `5`).
  - مستخدم آخر رقمه `userId = 7` هو **أدمن** في الجروب الخاص رقم `5`.
  1. يرسل المهاجم طلب `GET /group/7/posts/list?status=pending` (يضع رقم المستخدم الضحية `7` في رابط الجروب!).
  2. **قبل الإصلاح:**
     - الـ Controller يستدعي `listPostsService(5, 7, "pending")`.
     - الـ Service تستقبل الأول كـ `groupId = 5` والثاني كـ `userId = 7`!
     - تسأل القاعدة: هل المستخدم `7` أدمن في الجروب `5`؟ الإجابة **نعم**!
     - فينفّذ `groupRepo.listPosts(5, "pending")` ويرسل **منشورات المراجعة الخاصة بالجروب 5** إلى المهاجم `5`!
  3. **بعد الإصلاح:**
     - الـ Controller يستدعي `listPostsService(groupId=7, userId=5, status)`.
     - الـ Service تفحص هل المستخدم `5` أدمن في الجروب `7` -> الإجابة لا -> ترفض الطلب فوراً بـ `403 Unauthorized`.

### 6. الكود الكامل بعد الإصلاح

```ts
// src/apis/group/posts/list-posts/controller.ts (بعد الإصلاح)
import { catchError } from "../../../../utils/catch-error";
import { Request, Response } from "express";
import listPostsService from "./service";
import postStatus from "../../../../enums/post-status";

const allowedStatuses = new Set<string>(Object.values(postStatus));

const listPostsController = catchError(async (req: Request, res: Response) => {
  const groupId = Number(req.params.groupId);
  const userId = Number(req.user.id);
  const rawStatus = req.query.status;

  if (!Number.isInteger(groupId) || groupId <= 0) {
    return res.status(400).json({
      success: false,
      message: "A valid group ID is required",
    });
  }

  let status: postStatus | undefined;
  if (rawStatus !== undefined) {
    if (typeof rawStatus !== "string" || !allowedStatuses.has(rawStatus)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post status",
      });
    }
    status = rawStatus as postStatus;
  }

  const posts = await listPostsService(groupId, userId, status);

  return res.status(200).json({
    success: true,
    data: posts,
  });
});

export default listPostsController;
```

### 7. لماذا يحل هذا الكود المشكلة؟
- يمرّر `(groupId, userId, status)` بالترتيب المطابق تماماً لتوقيع `listPostsService`.
- يتحقق أن `groupId` عدد صحيح موجب، وأن `status` (إن وُجد) هو نص ينتمي لقيم `postStatus` فقط (`approved` أو `pending` أو `rejected`).
- يرسل استجابة JSON واحدة فقط بـ `return res.status(200).json(...)` سواء كانت القائمة فارغة أو تحتوي على منشورات.

---

## الثغرة الخامسة: مفاتيح JWT احتياطية ثابتة (`"secret"`) في `environment.ts`

- **الملف المتأثر:** [environment.ts](file:///c:/projects/facebook-clone/src/config/environment.ts)
- **الدوال المرتبطة:** `generateToken` في [generate-token.ts](file:///c:/projects/facebook-clone/src/utils/generate-token.ts) و`authenticate` في [authentication.ts](file:///c:/projects/facebook-clone/src/middlewares/authentication.ts)

### 1. الكود الكامل قبل الإصلاح (الكود الذي كان يحتوي على المشكلة)

```ts
// src/config/environment.ts (قبل الإصلاح)
import dotenv from "dotenv"

dotenv.config()

const PORT = process.env.PORT || 5000;
const ModeEnv = process.env.MODE_ENV || "production";
const DATABASE_URL = process.env.DATABASE_URL || "";
const BCRYPT_SALT=process.env.BCRYPT_SALT || 10;
const JWT_TOKEN_SECRET_KEY = process.env.JWT_TOKEN_SECRET_KEY || "secret";
const JWT_TOKEN_EXPIRES_IN=process.env.JWT_TOKEN_EXPIRES_IN||"15m"
const JWT_TOKEN_EXPIRES_IN_MS=process.env.JWT_TOKEN_EXPIRES_IN_MS||900000
const JWT_REFRESH_SECRET_KEY=process.env.JWT_REFRESH_SECRET_KEY || "secret";
const JWT_REFRESH_TOKEN_EXPIRES_IN=process.env.JWT_REFRESH_TOKEN_EXPIRES_IN||"15d"
const JWT_REFRESH_TOKEN_EXPIRES_IN_MS=process.env.JWT_REFRESH_TOKEN_EXPIRES_IN_MS||1296000000
const RANDOM_BYTES_FOR_PUBLIC_ID=process.env.RANDOM_BYTES_FOR_PUBLIC_ID||16
const environment={
    PORT,
    ModeEnv,
    DATABASE_URL,
    JWT_TOKEN_SECRET_KEY,
    BCRYPT_SALT,
    JWT_REFRESH_SECRET_KEY,
    JWT_TOKEN_EXPIRES_IN,
    JWT_REFRESH_TOKEN_EXPIRES_IN,
    JWT_TOKEN_EXPIRES_IN_MS,
    JWT_REFRESH_TOKEN_EXPIRES_IN_MS,
    RANDOM_BYTES_FOR_PUBLIC_ID
}

export default environment
```

### 2. شرح المشكلة بشكل بسيط
تخيّل أن خزنة البنك تعمل بمفتاح سرّي في الإعدادات، لكنك وضعت ملاحظة في الكود تقول: "لو نسيت ضبط المفتاح السرّي، استخدم كلمة `secret` الافتراضية!". إذا نُسيت هذه المتغيرات عند الرفع على السيرفر، يستطيع أي شخص أن يفتح الخزنة باستخدام الكلمة المعروفة `"secret"`.

### 3. الشرح التقني الدقيق
عند تشغيل التطبيق أو استيراد `environment.ts` في أي ملف:
- ينفّذ `dotenv.config()` لقراءة متغيرات `.env`.
- سابقاً، إذا كان `process.env.JWT_TOKEN_SECRET_KEY` أو `process.env.JWT_REFRESH_SECRET_KEY` غير معرّف أو فارغاً (`undefined` أو `""`)، كان المشغّل `|| "secret"` يُرجع السلسلة النصية `"secret"` بصمت ودون أي تحذير أو إيقاف للتشغيل.
- الأسوأ أن كلا المفتاحين (Access وRefresh) كانا يسقطان إلى نفس القيمة `"secret"`.

### 4. الدوال المرتبطة: ماذا تفعل وكيف تعمل؟ (مع كودها الكامل)

#### أ) دالة `requireEnv` (أُضيفت عند الإصلاح في [environment.ts](file:///c:/projects/facebook-clone/src/config/environment.ts))
- **ماذا تفعل؟** تفرض وجود متغير بيئة مطلوب وغير فارغ، وتوقف تشغيل السيرفر فوراً برسالة خطأ واضحة (Fail-Fast) إن كان مفقوداً.
- **كيف تعمل؟** تقرأ `process.env[name]?.trim()`؛ فإذا كان `undefined` أو سلسلة فارغة/مسافات ترمي `new Error(...)` أثناء تهيئة التطبيق.

#### ب) دالة `generateToken` في [generate-token.ts](file:///c:/projects/facebook-clone/src/utils/generate-token.ts)
- **ماذا تفعل؟** توقّع JWT يحتوي على `id` المستخدم وصلاحية انتهاء محددة باستخدام المفتاح السرّي الممرر لها.
- **كيف تعمل؟** تستدعي `jwt.sign({ id }, secretKey, { expiresIn })` لتوليد التوكن الموقّع بـ HMAC-SHA256.
```ts
import jwt from "jsonwebtoken"
const generateToken = (id: number,secretKey : string,JWT_EXPIRES:string): string => {

  return jwt.sign({ id }, secretKey as string, {
    expiresIn: JWT_EXPIRES as jwt.SignOptions["expiresIn"],
  });
};

export default generateToken;
```

#### ج) دالة `authenticate` في [authentication.ts](file:///c:/projects/facebook-clone/src/middlewares/authentication.ts)
- **ماذا تفعل؟** الـ Middleware المسؤول عن حماية كل مسارات `/user` و`/friends` و`/group` و`/post` والتحقق من هوية صاحب الطلب.
- **كيف تعمل؟** تستخرج التوكن من `Authorization: Bearer <token>`، ثم تستدعي `jwt.verify(token, environment.JWT_TOKEN_SECRET_KEY)`، ثم تتحقق من وجود المستخدم في قاعدة البيانات وتخزن بياناته في `req.user`.
```ts
export const authenticate = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    let token = "";

    if (
      req.headers.authorization &&
      req.headers.authorization.startsWith("Bearer")
    ) {
      token = req.headers.authorization.split(" ")[1];
    }

    if (!token) {
      return next(
        new AppError("You are not logged in. Please log in to get access", 401),
      );
    }

    const decoded = jwt.verify(
      token,
      environment.JWT_TOKEN_SECRET_KEY,
    ) as JwtPayload;

    const id = +decoded.id;
    const currentUser = await userRepo.findById(id);

    if (!currentUser) {
      return next(
        new AppError("The user belonging to this token no longer exists.", 401),
      );
    }

    req.user = {
      id: id,
      role: currentUser.role as Role,
      email: currentUser.email,
    };

    next();
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      return next(new AppError("Token expired. Please log in again.", 401));
    }
    if (err instanceof jwt.JsonWebTokenError) {
      return next(new AppError("Invalid token. Please log in again.", 401));
    }
    next(err);
  }
};
```

### 5. النتائج والأثر الأمني (ماذا يحدث لو لم تُصلَح؟)
- في حال نسيان ضبط متغير البيئة على سيرفر الإنتاج أو أي بيئة جديدة، يستطيع أي مهاجم توليد توكن JWT موقّع بكلمة `"secret"` لأي `userId` (مثل `id: 1`) والدخول كأي مستخدم أو أدمن دون معرفة كلمة مروره.

### لماذا كان هذا الكود ثغرة؟ وسيناريو الاستغلال عملياً (قبل مقابل بعد الإصلاح)

- **لماذا هذا الشكل يعتبر ثغرة؟**
  هذا يخالف مبدأ **Fail-Closed / Fail-Fast**: وجود قيمة احتياطية ثابتة (`|| "secret"`) يعني أن السيرفر لو أقلع بدون متغير البيئة (مثلاً عند النشر على Docker أو سيرفر جديد أو نسيان سطر في `.env`) فلن يتوقف، بل سيعمل بصمت بمفتاح معروف للجميع في الكود أو في العالم كله!
- **كيف يستغلها المهاجم عملياً؟**
  افترض أنك رفعت المشروع على سيرفر إنتاج جديد ونسيت إضافة `JWT_TOKEN_SECRET_KEY` في إعدادات الاستضافة (أو تُرك فارغاً):
  1. **قبل الإصلاح:** يقلع السيرفر بشكل طبيعي جداً دون أي خطأ، وتصبح قيمة `JWT_TOKEN_SECRET_KEY` هي `"secret"`.
  2. يلاحظ المهاجم (أو يجرّب آلياً بقائمة المفاتيح الشائعة مثل `secret` أو يقرأ الكود لو كان مفتوح المصدر) أن السيرفر يقبل توكنات موقّعة بـ `"secret"`.
  3. يصنع المهاجم على جهازه توكن JWT فيه `{ "id": 1 }` ويوقّعه بكلمة `"secret"`، ثم يرسله في الترويسة:
     `Authorization: Bearer <forged_jwt_signed_with_secret>`
  4. يدخل التوكن إلى `authenticate`، وتنجح `jwt.verify(token, "secret")` وتستخرج `id = 1`، وتجلب المستخدم رقم `1` من قاعدة البيانات وتضعه في `req.user` — **اختراق كامل لأي حساب (Full Account Takeover) بدون كلمة مرور!**
- **بعد الإصلاح:**
  عند غياب `JWT_TOKEN_SECRET_KEY` أو `JWT_REFRESH_SECRET_KEY` أو تركه فارغاً، ترمي `requireEnv` خطأً لحظة تشغيل السيرفر وتمنعه من الإقلاع بمفتاح ضعيف.

### 6. الكود الكامل بعد الإصلاح

```ts
// src/config/environment.ts (بعد الإصلاح)
import dotenv from "dotenv"

dotenv.config()

const requireEnv = (name: string): string => {
    const value = process.env[name]?.trim();
    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`);
    }
    return value;
};

const PORT = process.env.PORT || 5000;
const ModeEnv = process.env.MODE_ENV || "production";
const DATABASE_URL = process.env.DATABASE_URL || "";
const BCRYPT_SALT=process.env.BCRYPT_SALT || 10;
const JWT_TOKEN_SECRET_KEY = requireEnv("JWT_TOKEN_SECRET_KEY");
const JWT_TOKEN_EXPIRES_IN=process.env.JWT_TOKEN_EXPIRES_IN||"15m"
const JWT_TOKEN_EXPIRES_IN_MS=process.env.JWT_TOKEN_EXPIRES_IN_MS||900000
const JWT_REFRESH_SECRET_KEY = requireEnv("JWT_REFRESH_SECRET_KEY");
const JWT_REFRESH_TOKEN_EXPIRES_IN=process.env.JWT_REFRESH_TOKEN_EXPIRES_IN||"15d"
const JWT_REFRESH_TOKEN_EXPIRES_IN_MS=process.env.JWT_REFRESH_TOKEN_EXPIRES_IN_MS||1296000000
const RANDOM_BYTES_FOR_PUBLIC_ID=process.env.RANDOM_BYTES_FOR_PUBLIC_ID||16
const environment={
    PORT,
    ModeEnv,
    DATABASE_URL,
    JWT_TOKEN_SECRET_KEY,
    BCRYPT_SALT,
    JWT_REFRESH_SECRET_KEY,
    JWT_TOKEN_EXPIRES_IN,
    JWT_REFRESH_TOKEN_EXPIRES_IN,
    JWT_TOKEN_EXPIRES_IN_MS,
    JWT_REFRESH_TOKEN_EXPIRES_IN_MS,
    RANDOM_BYTES_FOR_PUBLIC_ID
}

export default environment
```

### 7. لماذا يحل هذا الكود المشكلة؟
يتبع مبدأ **Fail-Fast**: بدلاً من الاستمرار سرّاً بمفتاح ضعيف معروف عالمياً، يرفض التطبيق الإقلاع من الأساس إذا غاب `JWT_TOKEN_SECRET_KEY` أو `JWT_REFRESH_SECRET_KEY` أو كان فارغاً، فتُكتشف مشكلة الإعدادات فوراً أثناء النشر قبل استقبال أي طلب.

---

## التحقق والاختبارات المضافة
تمت إضافة ملف اختبارات [critical-security-fixes.test.cjs](file:///c:/projects/facebook-clone/tests/critical-security-fixes.test.cjs) للتحقق آلياً من جميع الإصلاحات الخمسة ومنع عودتها مستقبلاً، وتشغيله مع باقي اختبارات المشروع وفحص `tsc --noEmit`.
