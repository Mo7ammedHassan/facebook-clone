
const filterFeed = (posts: any[], currentUserId: number, myFriendIds: number[], myGroupIds: number[]) => {
   return posts.filter((post : any) => {
      if (post.groupId && post.group?.isPrivate && !myGroupIds.includes(post.groupId)) {
         return false;
      }
      if (post.isPrivate && post.userId !== currentUserId) {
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
      // private post (Only Me) is visible only to its author
      if(originalPost.isPrivate && originalPost.userId !== currentUserId){
         return false;
      }
      return true;
   });
};

export default filterFeed;