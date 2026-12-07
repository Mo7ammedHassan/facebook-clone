export interface GetUserTimelineInput {
  currentUserId: number;
  username: string;
  limit: number;
  cursor?: number;
}
