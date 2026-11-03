import "server-only";
import type { ContentItem, SocialAccount } from "@prisma/client";
import { decryptSecret } from "@/lib/crypto";
import { composeCaption } from "@/lib/ai/review";
import { stringList } from "@/lib/json";
import { getPlatform, type PlatformId } from "@/lib/platforms";
import { integrationStatus } from "@/lib/integrations/oauth";

export class PublishError extends Error {
  constructor(message: string, public retryable: boolean, public code = "publish_failed") {
    super(message);
  }
}

export type PublishOutcome =
  | { kind: "published"; platformPostId: string; url: string | null; simulated: boolean }
  | { kind: "reminder"; reason: string };

/** How a given account+format will be published. Shown in the UI before scheduling. */
export function publishRoute(account: Pick<SocialAccount, "platform" | "isDemo" | "connectionStatus">, format: string) {
  const meta = getPlatform(account.platform);
  if (account.connectionStatus !== "connected") return { mode: "blocked" as const, reason: "Account needs to be reconnected before publishing." };
  if (account.isDemo) return { mode: "simulated" as const, reason: "Demo account: publishing is simulated and nothing is sent to a platform." };
  const status = integrationStatus(meta.id);
  if (!status.publishingVerified) return { mode: "reminder" as const, reason: `Direct publishing to ${meta.name} isn't enabled in this environment yet. You'll get a reminder with the content ready to post.` };
  if (!meta.apiPublishFormats.includes(format as never)) return { mode: "reminder" as const, reason: `${meta.name} ${format} posts can't be published via the API. You'll get a reminder instead.` };
  return { mode: "direct" as const, reason: `Published to ${meta.name} through the official API.` };
}

/**
 * Publishes one content item. Must only be called by the job runner, which guarantees
 * at-most-once invocation per (content, scheduledAt) via its state guard.
 */
export async function publishContent(account: SocialAccount, item: ContentItem, idempotencyKey: string): Promise<PublishOutcome> {
  const route = publishRoute(account, item.format);
  if (route.mode === "blocked") throw new PublishError(route.reason, false, "account_disconnected");
  if (route.mode === "reminder") return { kind: "reminder", reason: route.reason };
  if (route.mode === "simulated") {
    return { kind: "published", platformPostId: `demo_${idempotencyKey.slice(-12)}`, url: null, simulated: true };
  }
  if (!account.encryptedAccessToken) throw new PublishError("No access token stored for this account. Reconnect it.", false, "missing_token");
  if (account.tokenExpiresAt && account.tokenExpiresAt < new Date()) throw new PublishError("Access expired. Reconnect the account.", false, "token_expired");
  const token = decryptSecret(account.encryptedAccessToken);
  const text = composeCaption({ hook: item.hook, caption: item.caption, cta: item.cta, hashtags: stringList(item.hashtags) });

  switch (account.platform as PlatformId) {
    case "linkedin":
      return publishLinkedInText(account, token, text);
    default:
      // Other adapters are added here once verified in the platform's sandbox/review.
      return { kind: "reminder", reason: "This platform adapter is not enabled yet." };
  }
}

async function publishLinkedInText(account: SocialAccount, token: string, text: string): Promise<PublishOutcome> {
  const res = await fetch("https://api.linkedin.com/rest/posts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "LinkedIn-Version": "202410",
      "X-Restli-Protocol-Version": "2.0.0",
    },
    body: JSON.stringify({
      author: `urn:li:person:${account.platformAccountId}`,
      commentary: text,
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    }),
  });
  if (res.status === 401) throw new PublishError("LinkedIn rejected the access token. Reconnect the account.", false, "token_invalid");
  if (res.status === 429 || res.status >= 500) throw new PublishError(`LinkedIn is temporarily unavailable (${res.status}).`, true);
  if (!res.ok) throw new PublishError(`LinkedIn rejected the post (${res.status}).`, false);
  const id = res.headers.get("x-restli-id");
  // Never claim success without a platform-confirmed identifier.
  if (!id) throw new PublishError("LinkedIn did not confirm the post ID; check your LinkedIn profile before retrying.", false, "unconfirmed");
  return { kind: "published", platformPostId: id, url: `https://www.linkedin.com/feed/update/${id}`, simulated: false };
}
