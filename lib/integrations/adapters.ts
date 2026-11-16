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
import { FacebookError, publishToFacebook } from "@/lib/integrations/facebook";
import { FB_VIDEO_SCOPE, fbPostType, parseFbPublishState, type FbPublishState } from "@/lib/integrations/facebook-parse";
import { XError, publishToX } from "@/lib/integrations/x";
import { X_MEDIA_SCOPE } from "@/lib/integrations/x-parse";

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

/**
 * publishRoute, plus checks that depend on the post's media: a Facebook video needs Meta's video
 * permission, and an X post with a video (not built yet) or with photos but without media.write can't
 * be published directly, so those posts get a reminder rather than a refused API call.
 */
export function publishRouteFor(
  account: Parameters<typeof publishRoute>[0],
  format: string,
  media: { mimeType: string }[],
) {
  const route = publishRoute(account, format);
  if (route.mode !== "direct") return route;
  if (account.platform === "x") {
    if (media.some((m) => !m.mimeType.startsWith("image/"))) {
      return { mode: "reminder" as const, reason: "Videos can't be published to X directly yet. You'll get a reminder with the post ready to paste." };
    }
    if (media.length && !stringList(account.grantedScopes).includes(X_MEDIA_SCOPE)) {
      return { mode: "reminder" as const, reason: `Posting photos to X needs the ${X_MEDIA_SCOPE} permission, which wasn't granted. Reconnect the account to publish photos directly. You'll get a reminder instead.` };
    }
    return route;
  }
  if (account.platform !== "facebook") return route;
  const plan = fbPostType(format, media);
  if ("type" in plan && plan.type === "video" && !stringList(account.grantedScopes).includes(FB_VIDEO_SCOPE)) {
    return { mode: "reminder" as const, reason: `Posting videos to a Facebook Page needs the ${FB_VIDEO_SCOPE} permission, which wasn't granted. Reconnect and allow it to publish videos directly. You'll get a reminder instead.` };
  }
  return route;
}

/** The post's media, in the order chosen (files deleted since are skipped). */
async function postMedia(item: ContentItem) {
  const ids = stringList(item.mediaAssetIds);
  const assets = ids.length ? await db.mediaAsset.findMany({ where: { id: { in: ids }, workspaceId: item.workspaceId } }) : [];
  return ids.map((id) => assets.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
}

/** Publishing progress lives in the post's platformPayload under the platform's key, next to anything else stored there. */
async function savePublishState(contentId: string, key: "instagram" | "facebook", state: IgPublishState | FbPublishState | null) {
  const row = await db.contentItem.findUnique({ where: { id: contentId }, select: { platformPayload: true } });
  const payload = parseJson<Record<string, unknown>>(row?.platformPayload ?? "{}", {});
  if (state) payload[key] = state;
  else delete payload[key];
  await db.contentItem.update({ where: { id: contentId }, data: { platformPayload: toJson(payload) } });
}

/**
 * Publishes one content item. Must only be called by the job runner. Its state guard lets only one job
 * start publishing a post at its scheduled time, but a retry after an error or a cut-off run calls this
 * again. The Instagram and Facebook adapters save their progress and check it first, so they don't post
 * twice; while a reel is processing, or a video upload Facebook didn't answer may still appear, they
 * make the job wait (JobDeferred) instead of uploading again. The LinkedIn and X adapters have no such
 * check (neither platform has an idempotency key): a timeout after the post request was sent is reported
 * as not retryable, but a retry after a cut-off run, or after the database write that follows a
 * successful post, can post twice there.
 */
export async function publishContent(account: SocialAccount, item: ContentItem, idempotencyKey: string): Promise<PublishOutcome> {
  const route = publishRouteFor(account, item.format, await postMedia(item));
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
          saveState: (state) => savePublishState(item.id, "instagram", state),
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
    case "facebook": {
      const media = (await postMedia(item)).map((a) => ({ id: a.id, storagePath: a.storagePath, mimeType: a.mimeType, sizeBytes: a.sizeBytes, fileName: a.fileName }));
      try {
        const result = await publishToFacebook({
          account,
          token,
          contentId: item.id,
          format: item.format,
          text,
          altText: item.altText || undefined,
          media,
          state: parseFbPublishState(parseJson<Record<string, unknown>>(item.platformPayload, {}).facebook, item.id),
          saveState: (state) => savePublishState(item.id, "facebook", state),
        });
        // A video upload Facebook didn't answer isn't on the Page yet: look again later, without using up a retry.
        if (result.kind === "waiting") throw new JobDeferred("Looking for the video Facebook didn't confirm. It isn't on the Page yet.", result.retryInMs, result.since);
        return { kind: "published", platformPostId: result.postId, url: result.url, simulated: false };
      } catch (err) {
        if (!(err instanceof FacebookError)) throw err;
        if (err.kind === "auth") await markExpired(account, "Facebook no longer accepts this connection. Reconnect the Page to keep publishing.");
        throw new PublishError(err.message, err.retryable, `facebook_${err.kind}`, err.retryAfterMs);
      }
    }
    case "x": {
      const media = (await postMedia(item)).map((a, i) => ({
        storagePath: a.storagePath,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        fileName: a.fileName,
        altText: i === 0 ? item.altText || undefined : undefined,
      }));
      try {
        const { id, url } = await publishToX({ account, token, text, media });
        return { kind: "published", platformPostId: id, url, simulated: false };
      } catch (err) {
        if (!(err instanceof XError)) throw err;
        if (err.kind === "auth") await markExpired(account, "X no longer accepts this connection. Reconnect the account to keep publishing.");
        throw new PublishError(err.message, err.retryable, `x_${err.kind}`, err.retryAfterMs);
      }
    }
    default:
      // Other adapters are added here once verified in the platform's sandbox/review.
      return { kind: "reminder", reason: "This platform adapter is not enabled yet." };
  }
}
