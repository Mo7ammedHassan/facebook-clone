import { Request, Response } from "express";
import { catchError } from "../../../../utils/catch-error";
import { PostStatus } from "../../../../Repositories/post.repository";
import updateGroupPostStatusService from "./service";

const updateGroupPostStatusController = catchError(
  async (req: Request, res: Response) => {
    const groupId = Number(req.params.groupId);
    if (!Number.isInteger(groupId) || groupId <= 0) {
      return res.status(400).json({
        success: false,
        message: "A valid group ID is required",
      });
    }

    const postId = Number(req.params.postId);
    if (!Number.isInteger(postId) || postId <= 0) {
      return res.status(400).json({
        success: false,
        message: "A valid post ID is required",
      });
    }

    const { status } = req.body ?? {};
    const actorId = req.user.id;

    const post = await updateGroupPostStatusService({
      groupId,
      postId,
      actorId,
      status,
    });

    return res.status(200).json({
      success: true,
      message:
        status === PostStatus.approved
          ? "Post approved successfully"
          : "Post rejected successfully",
      data: post,
    });
  },
);

export default updateGroupPostStatusController;
