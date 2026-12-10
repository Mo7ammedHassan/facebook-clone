export interface ListSavedPostsInput {
  currentUserId: number;
  limit: number;
  cursor?: number;
}

export interface SavedPostItem {
  savedId: number;
  savedAt: Date;
  postId: number;
  isUnavailable: boolean;
  message?: string;
  post: any | null;
}

export interface ListSavedPostsResult {
  savedPosts: SavedPostItem[];
  nextCursor: number | null;
  hasMore: boolean;
}
