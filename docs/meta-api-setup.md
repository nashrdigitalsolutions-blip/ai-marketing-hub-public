# Meta (Instagram & Facebook) API setup

The platform integrates **only through official Meta APIs**: Meta OAuth, the Graph API, webhooks and the Marketing API. It never asks for Instagram or Facebook passwords and never scrapes.

> Phase status: **account connection (OAuth, token checks, reconnect, disconnect) is built (Phase 2).** Publishing, inbox webhooks and ads sync follow in Phases 3–6. Whenever you don't have Meta access, the platform runs in **Mock Social API mode** (`META_MODE=mock`, the default). In mock mode, connecting creates simulated accounts with simulated tokens, and every simulated account, post, message, comment and metric is stored with `is_mock = true` and shown with a *Simulated* badge.

## 1. Account requirements

- Each Instagram account must be a **Professional account** (Business or Creator) **linked to a Facebook Page**.
- You need admin access to the Pages, and to the ad accounts for the ads module.

## 2. Create a Meta app (free)

1. Go to https://developers.facebook.com/apps and choose **Create app**. Pick the **Business** type.
2. Add these products: **Facebook Login for Business**, **Instagram** (Instagram API with Facebook Login), **Webhooks**, and **Marketing API** (for ads).
3. Under **App settings → Basic**, copy the **App ID** and **App Secret** into `.env`:

   ```
   META_MODE=live
   META_APP_ID=...
   META_APP_SECRET=...
   META_GRAPH_VERSION=v21.0
   META_OAUTH_REDIRECT_URI=http://localhost:3000/api/v1/meta/oauth/callback
   ```

4. Add the redirect URI to **Facebook Login → Settings → Valid OAuth Redirect URIs**.

## 3. Permissions requested

The **Connect accounts** button requests these permissions (`packages/meta/src/scopes.ts`). On Meta's consent screen the user chooses which Pages and Instagram accounts to share, and can untick permissions; the app stores only what was actually granted.

| Permission | Used for |
|---|---|
| `pages_show_list`, `business_management` | List the Pages you manage, including Business Manager Pages |
| `instagram_basic` | Read the Instagram professional account linked to each Page |
| `pages_manage_posts`, `instagram_content_publish` | Publishing (Phase 3) |
| `pages_read_engagement` | Page posts, followers and engagement |
| `pages_manage_metadata` | Subscribe Pages to webhooks |
| `pages_messaging`, `instagram_manage_messages` | Inbox replies (Phase 4) |
| `instagram_manage_comments`, `pages_manage_engagement` | Comment replies, hiding spam comments (Phase 6) |

**Ads (Phase 6).** *Ad Campaigns → Connect ad account* runs a separate consent dialog that asks only for `ads_read`, `ads_management` and `business_management` (`ADS_SCOPES` in `packages/meta/src/ads.ts`). It uses the same redirect URI as above. You pick which ad accounts to share; each is stored with its own encrypted token.

| Permission | Used for |
|---|---|
| `ads_read` | Campaign list and daily insights (`/act_<id>/campaigns`, `/act_<id>/insights`) |
| `ads_management` | Only for changes a person approved: daily budget and status (`POST /<campaign_id>`) and creating approved campaigns (always created `PAUSED`) |

The app never raises a budget, resumes a campaign or launches one without an owner/admin approval, never exceeds the campaign or workspace limit, and only marks a change done after Meta's response confirms it.

In **Development mode**, these work for people with a role on the app (admins, developers, testers) without App Review. Serving other businesses' accounts requires **App Review** and **Business Verification**.

## 4. Connecting accounts (live mode)

1. Set the variables from step 2, restart the app and open **Social Accounts**. The badge at the top changes to *Live Meta Graph API*. If a variable is missing, the page says which one and connecting stays disabled.
2. Click **Connect accounts**, choose the brand and click **Continue with Facebook**.
3. On facebook.com, pick the Pages (and their Instagram accounts) to share. You return to Social Accounts with a confirmation.

What happens on the server (`/api/v1/meta/oauth/callback`):

- The OAuth `state` is checked against a 10-minute, httpOnly, encrypted cookie that also records who started the flow and for which brand.
- The code is exchanged for a short-lived user token, which is upgraded to a long-lived (~60-day) token. Graph calls carry `appsecret_proof`.
- `/me/accounts` returns each granted Page with its Page token and linked Instagram account. Page tokens derived from a long-lived user token don't expire. Instagram accounts use their Page's token.
- Each Page and Instagram account is saved to the chosen brand with its token encrypted. An account already connected to **another brand** is skipped, not moved, so brand data never mixes.

**Reconnect** runs the same flow for one account and only updates that account. **Check** calls Meta's `/debug_token` and marks the account *Reconnect needed* when Meta reports the token invalid (for example after a password change or removed permissions). **Disconnect** deletes the stored token; to also remove the app on Meta's side, use Facebook Settings → Business integrations.

## 5. Webhooks

Webhooks need a public HTTPS URL. For local development, use a free tunnel such as `cloudflared tunnel --url http://localhost:3000`.

- Callback URL: `https://<your-tunnel>/api/v1/meta/webhooks`
- Verify token: the value of `META_WEBHOOK_VERIFY_TOKEN`
- Subscribe to `messages`, `feed` and `comments` (Page), and to `messages` and `comments` (Instagram).

The endpoint is live: the handshake returns `hub.challenge` only when the verify token matches (use a random value of at least 8 characters), and each delivery is verified against `X-Hub-Signature-256` with the App Secret before it is parsed. Unsigned or forged requests get `401`. Messages and comments are stored and deduplicated by message or comment ID, the endpoint answers `200` straight away, and the AI support agent runs right after. Echoes of the Page's own messages are ignored. Set `META_APP_SECRET`: without it, deliveries are rejected.

## 6. Platform rules the app enforces

- Replies to DMs only within the **24-hour standard messaging window** (AI and standard replies). A human agent can reply for up to 7 days using the `HUMAN_AGENT` message tag. After that, sending is blocked.
- Inbox replies use `POST /{page-id}/messages` (Messenger and Instagram DMs), `POST /{comment-id}/comments` (Facebook comments) and `POST /{comment-id}/replies` (Instagram comments).
- Customers who withdrew or denied consent never get automatic replies.
- **No unsolicited bulk messages.** Commenters are never mass-DMed.
- Ads run in **recommendation mode**: creating or launching campaigns, raising budgets and changing targeting all require approval and are capped by `adSpendDailyLimit` and each campaign's `budget_limit`.
- A campaign is reported as launched **only after the Marketing API confirms success**.

## 7. Publishing

The publisher uses only official endpoints with the Page access token:

| Content | Facebook Page | Instagram professional account |
|---|---|---|
| Text only | `POST /{page-id}/feed` | not allowed (Instagram needs media) |
| One image | `POST /{page-id}/photos` | `POST /{ig-id}/media` (`image_url`) → `media_publish` |
| Several images | unpublished `photos` + `/feed` with `attached_media` | carousel: child containers → `media_type=CAROUSEL` → `media_publish` (2–10 items) |
| Video / Reel | `POST /{page-id}/videos` (`file_url`) | `media_type=REELS` (`video_url`) → wait for `status_code=FINISHED` → `media_publish` |
| Story | not supported by the API | `media_type=STORIES` |

- Media must be **public https URLs** that Meta can download.
- Content is checked before scheduling (caption ≤ 2,200 characters and ≤ 30 hashtags on Instagram, media counts per format). In live mode problems block scheduling; for simulated accounts they are shown as warnings.
- Instagram content publishing is limited to 100 API-published posts per account per 24 hours.
- Permissions used: `pages_manage_posts`, `pages_read_engagement`, `instagram_basic`, `instagram_content_publish`.

## 8. Token handling

Long-lived Page and user tokens are encrypted with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) before storage. They are never returned by the API, never sent to the browser and never stored in localStorage. Token expiry is tracked (`token_status`, `token_expires_at`, `token_checked_at`). Accounts whose token expires within 7 days are marked *Expiring*; expired or invalid ones are marked *Reconnect needed*. Both are flagged on the dashboard and on Social Accounts with a *Reconnect* action. **Check all tokens** (`POST /api/v1/social-accounts/check-all`) re-validates every account and is the hook for the account-health automation in Phase 7.
