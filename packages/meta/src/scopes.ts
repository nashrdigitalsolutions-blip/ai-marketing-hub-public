/**
 * Permissions requested through Facebook Login for Business. Each one maps to
 * a feature; Meta App Review is required before they work for accounts that
 * are not app admins/testers. Ads permissions are requested separately when
 * the Ads module connects an ad account.
 */
export const META_LOGIN_SCOPES = [
  "pages_show_list", // list the Pages the user manages
  "pages_read_engagement", // read Page posts, followers and insights
  "pages_manage_posts", // publish to Facebook Pages
  "pages_manage_metadata", // subscribe Pages to webhooks
  "pages_manage_engagement", // reply to and hide Facebook comments
  "pages_messaging", // reply to Messenger conversations
  "instagram_basic", // read the linked Instagram professional account
  "instagram_content_publish", // publish to Instagram
  "instagram_manage_comments", // read and reply to Instagram comments
  "instagram_manage_messages", // reply to Instagram DMs
  "business_management", // Pages owned through Business Manager
] as const;

export const FACEBOOK_PAGE_SCOPES = META_LOGIN_SCOPES.filter((s) => s.startsWith("pages_") || s === "business_management");
export const INSTAGRAM_SCOPES = META_LOGIN_SCOPES.filter((s) => s.startsWith("instagram_") || s === "pages_show_list");

export const SCOPE_DESCRIPTIONS: Record<string, string> = {
  pages_show_list: "List your Facebook Pages",
  pages_read_engagement: "Read Page posts, followers and engagement",
  pages_manage_posts: "Publish posts to your Pages",
  pages_manage_metadata: "Receive Page events through webhooks",
  pages_manage_engagement: "Reply to and hide comments on your Pages",
  pages_messaging: "Reply to Messenger conversations",
  instagram_basic: "Read your Instagram profile",
  instagram_content_publish: "Publish to Instagram",
  instagram_manage_comments: "Read and reply to Instagram comments",
  instagram_manage_messages: "Reply to Instagram DMs",
  business_management: "Access Pages owned through Business Manager",
};
