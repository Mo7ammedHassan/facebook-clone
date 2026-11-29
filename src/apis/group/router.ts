import { Router } from "express";
import createGroupController from "./group-management/create-group/controller";
import upload from "../../middlewares/storage-multer";
import { authenticate } from "../../middlewares/authentication";
import createPostController from "./posts/create-post/controller";
import requestJoinToGroupController from "./group-management/request-join-to group/controller";
import listRequestsJoinToGroupController from "./group-management/list-requests-join-to-group/controller";
import updateGroupRequestStatusController from "./group-management/update-group-request-status/controller";
import listPostsController from "./posts/list-posts/controller";
import cancelGroupRequestController from "./group-management/cancel-group-request/controller";
import checkUserJoinedToGroupController from "./group-management/check-user-joined-to-group/controller";
import groupDetailsController from "./group-management/group-details/controller";
import discoverMembersController from "./group-management/discover-members/controller";
import updateRoleController from "./group-management/update-role/controller";
import leaveGroupController from "./group-management/leave-group/controller";
import validate from "../../middlewares/validate-body.middleware";
import updateGroupPostStatusController from "./posts/update-post-status/controller";
import { updateGroupPostStatusSchema } from "./posts/update-post-status/validation";

const groupRouter = Router();

groupRouter.use(authenticate);

groupRouter.post("/create", upload.single("cover"), createGroupController);

groupRouter.post(
  "/:groupId/posts/create",
  upload.array("images", 30),
  createPostController,
);

groupRouter.get("/:groupId/group-details", groupDetailsController);

groupRouter.get("/:groupId/discover-members", discoverMembersController);

groupRouter.patch("/:groupId/update-role/:targetUserid", updateRoleController);

groupRouter.delete("/:groupId/leave", leaveGroupController);
groupRouter.get("/:groupId/posts/list", listPostsController);
//list post using status(not test)
groupRouter.patch(
  "/:groupId/posts/:postId/status",
  validate(updateGroupPostStatusSchema),
  updateGroupPostStatusController,
);
groupRouter.post("/:groupId/request-join", requestJoinToGroupController);

groupRouter.get(
  "/:groupId/check-user-joined-to-group",
  checkUserJoinedToGroupController,
);

groupRouter.delete("/:groupId/cancel-request", cancelGroupRequestController); //(not test)
groupRouter.get(
  "/:groupId/list-requests-join",
  listRequestsJoinToGroupController,
);

groupRouter.patch(
  "/:groupId/requests-join/:requestId",
  updateGroupRequestStatusController,
);

export default groupRouter;
