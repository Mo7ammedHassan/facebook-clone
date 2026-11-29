export interface CreateShareDTO {
  sourcePostId: number;
  userId: number;
  groupId: number | null;
  commentOnPost?: string;
}
