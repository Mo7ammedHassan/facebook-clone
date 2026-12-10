import { Router } from "express";
import createPostController from "./create-post/controller";
import { authenticate } from "../../middlewares/authentication";
import upload from "../../middlewares/storage-multer";
import feedController from "./feed/controller";
import createPostWithoutImageController from "./create post without image/controller";
import getPostByIdController from "./get-post-by-Id/controller";
import softDeletePostController from "./soft-delete/controller";
import updatePostController from "./update-post/controller";
import createShareController from "./share-post/controller";
import validate from "../../middlewares/validate-body.middleware";
import { createShareSchema } from "./share-post/validation";
import getUserTimelineController from "./user-timeline/controller";
import savePostController from "./saved-posts/save-post/controller";
import unsavePostController from "./saved-posts/unsave-post/controller";
import listSavedPostsController from "./saved-posts/list-saved-posts/controller";

const postRouter = Router();

postRouter.use(authenticate);

postRouter.post("/create-without-image", createPostWithoutImageController);

postRouter.post("/create", upload.array("images", 30), createPostController);

postRouter.post("/:sourcePostId/share", validate(createShareSchema), createShareController);

postRouter.post("/:postId/save", savePostController);

postRouter.delete("/:postId/save", unsavePostController);

postRouter.get("/feed", feedController);

postRouter.get("/saved", listSavedPostsController);

postRouter.get("/user/:username", getUserTimelineController);

postRouter.get("/:postId", getPostByIdController);

// { content?: string, commentOnPost?: string | null, imageIds?: number[], images?: File[] }
postRouter.patch("/:postId", upload.array("images", 30), updatePostController);

postRouter.delete("/:postId", softDeletePostController);

export default postRouter;
