export interface SavePostInput {
  currentUserId: number;
  postId: number;
}

export interface SavePostResult {
  savedId: number;
  postId: number;
  savedAt: Date;
  created: boolean;
}
