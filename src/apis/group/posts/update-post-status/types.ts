import { PostStatus } from "../../../../Repositories/post.repository";

export type ReviewableGroupPostStatus =
  | PostStatus.approved
  | PostStatus.rejected;

export interface UpdateGroupPostStatusDTO {
  groupId: number;
  postId: number;
  actorId: number;
  status: ReviewableGroupPostStatus;
}
