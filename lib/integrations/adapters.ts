import "server-only";
import type { ContentItem, SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { composeCaption } from "@/lib/ai/review";
import { parseJson, stringList, toJson } from "@/lib/json";
import { getPlatform, type PlatformId } from "@/lib/platforms";
import { postingPermission } from "@/lib/account-capabilities";
import { JobDeferred } from "@/lib/jobs/queue";
import { integrationStatus } from "@/lib/integrations/oauth";
import { ensureAccessToken, markExpired } from "@/lib/integrations/tokens";
import { LinkedInError, publishToLinkedIn } from "@/lib/integrations/linkedin";
import { InstagramError, publishToInstagram } from "@/lib/integrations/instagram";
import { parsePublishState, type IgPublishState } from "@/lib/integrations/instagram-parse";

export class PublishError extends Error {
  constructor(message: string, public retryable: boolean, public code = "publish_failed", public retryAfterMs: number | null = null) {
    super(message);
  }
}

export type PublishOutcome =
  | { kind: "published"; platformPostId: string; url: string | null; simulated: boolean }
  | { kind: "reminder"; reason: string };

/** How a given account+format will be published. Shown in the UI before scheduling. */
export function publishRoute(account: Pick<SocialAccount, "platform" | "isDemo" | "connectionStatus" | "grantedScopes" | "accountType">, format: string) {
  const meta = getPlatform(account.platform);
  if (account.connectionStatus !== "connected") return { mode: "blocked" as const, reason: "Account needs to be reconnected before publishing." };
  if (account.isDemo) return { mode: "simulated" as const, reason: "Demo account: publishing is simulated and nothing is sent to a platform." };
  const status = integrationStatus(meta.id);
  if (!status.publishingVerified) return { mode: "reminder" as const, reason: `Direct publishing to ${meta.name} isn't enabled in this environment yet. You'll get a reminder with the content ready to post.` };
  // Posting needs the platform permission; without it the API call would fail, so remind instead.
  if (!postingPermission({ platform: meta.id, accountType: account.accountType, grantedScopes: stringList(account.grantedScopes) }).ok) {
    return { mode: "reminder" as const, reason: `The ${meta.name} posting permission wasn't granted for this account. Reconnect and allow posting to publish directly. You'll get a reminder instead.` };
  }
  if (!meta.apiPublishFormats.includes(format as never)) return { mode: "reminder" as const, reason: `${meta.name} ${format} posts can't be published via the API. You'll get a reminder instead.` };
  return { mode: "direct" as const, reason: `Published to ${meta.name} through the official API.` };
}

/** The post's media, in the order chosen (files deleted since are skipped). */
async function postMedia(item: ContentItem) {
  const ids = stringList(item.mediaAssetIds);
  const assets = ids.length ? await db.mediaAsset.findMany({ where: { id: { in: ids }, workspaceId: item.workspaceId } }) : [];
  return ids.map((id) => assets.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
}

/** Instagram publishing progress lives in the post's platformPayload, next to anything else stored there. */
async function saveInstagramState(contentId: string, state: IgPublishState | null) {
  const row = await db.contentItem.findUnique({ where: { id: contentId }, select: { platformPayload: true } });
  const payload = parseJson<Record<string, unknown>>(row?.platformPayload ?? "{}", {});
  if (state) payload.instagram = state;
  else delete payload.instagram;
  await db.contentItem.update({ where: { id: contentId }, data: { platformPayload: toJson(payload) } });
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
  const text = composeCaption({ hook: item.hook, caption: item.caption, cta: item.cta, hashtags: stringList(item.hashtags) });
  let token: string;
  try {
    token = await ensureAccessToken(account);
  } catch (err) {
    throw new PublishError(err instanceof Error ? err.message : "Access expired. Reconnect the account.", false, "token_expired");
  }

  switch (account.platform as PlatformId) {
    case "linkedin": {
      const media = (await postMedia(item)).map((a, i) => ({ storagePath: a.storagePath, mimeType: a.mimeType, altText: i === 0 ? item.altText || undefined : undefined }));
      try {
        const { urn, url } = await publishToLinkedIn({ account, token, text, media });
        return { kind: "published", platformPostId: urn, url, simulated: false };
      } catch (err) {
        if (err instanceof LinkedInError) throw new PublishError(err.message, err.retryable, `linkedin_${err.kind}`, err.retryAfterMs);
        throw err;
      }
    }
    case "instagram": {
      const media = await postMedia(item);
      try {
        const result = await publishToInstagram({
          account,
          token,
          contentId: item.id,
          format: item.format,
          caption: text,
          altText: item.altText || undefined,
          media,
          state: parsePublishState(parseJson<Record<string, unknown>>(item.platformPayload, {}).instagram, item.id),
          saveState: (state) => saveInstagramState(item.id, state),
        });
        // Instagram is still processing a video: check again shortly, without using up a retry.
        if (result.kind === "processing") throw new JobDeferred("Instagram is processing the video.", result.retryInMs, result.since);
        return { kind: "published", platformPostId: result.mediaId, url: result.url, simulated: false };
      } catch (err) {
        if (!(err instanceof InstagramError)) throw err;
        if (err.kind === "auth") await markExpired(account, "Instagram no longer accepts this connection. Reconnect the account to keep publishing and syncing.");
        throw new PublishError(err.message, err.retryable, `instagram_${err.kind}`, err.retryAfterMs);
      }
    }
    default:
      // Other adapters are added here once verified in the platform's sandbox/review.
      return { kind: "reminder", reason: "This platform adapter is not enabled yet." };
  }
}
