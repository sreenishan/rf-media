import "server-only";
import type { ContentItem, SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { composeCaption } from "@/lib/ai/review";
import { parseJson, stringList, toJson } from "@/lib/json";
import { getPlatform, mediaPublishesDirectly, type PlatformId } from "@/lib/platforms";
import { postingPermission } from "@/lib/account-capabilities";
import { JobDeferred } from "@/lib/jobs/queue";
import { integrationStatus } from "@/lib/integrations/oauth";
import { ensureAccessToken, markExpired } from "@/lib/integrations/tokens";
import { LinkedInError, earlierAttempt, publishToLinkedIn } from "@/lib/integrations/linkedin";
import { parseLiPublishState, type LiPublishState } from "@/lib/integrations/linkedin-parse";
import { InstagramError, publishToInstagram } from "@/lib/integrations/instagram";
import { parsePublishState, type IgPublishState } from "@/lib/integrations/instagram-parse";
import { FacebookError, publishToFacebook } from "@/lib/integrations/facebook";
import { parseFbPublishState, type FbPublishState } from "@/lib/integrations/facebook-parse";

export class PublishError extends Error {
  constructor(message: string, public retryable: boolean, public code = "publish_failed", public retryAfterMs: number | null = null) {
    super(message);
  }
}

export type PublishOutcome =
  | { kind: "published"; platformPostId: string; url: string | null; simulated: boolean }
  | { kind: "reminder"; reason: string }
  /** recoverOnly: no earlier attempt went live, and nothing was sent. */
  | { kind: "not_published" };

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
 * publishRoute for a post with its media. Page videos need only pages_manage_posts (Meta's Video API
 * publishing guide), the same as any Page post, so the media doesn't change a Page's route. LinkedIn's
 * adapter sends images only: a LinkedIn post with a video attached gets a reminder even when its format
 * ("post", "carousel") publishes directly, as the Accounts page promises for video. Sending it to the
 * adapter instead would fail the post for good.
 */
export function publishRouteFor(account: Parameters<typeof publishRoute>[0], format: string, media: { mimeType: string }[]) {
  const route = publishRoute(account, format);
  if (route.mode === "direct" && !mediaPublishesDirectly(account.platform, media)) {
    const name = getPlatform(account.platform).name;
    const what = media.some((m) => m.mimeType.startsWith("video/")) ? "video" : "files that aren't images";
    return { mode: "reminder" as const, reason: `${name} posts with ${what} can't be published directly yet. You'll get a reminder with the post ready to publish yourself.` };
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
async function savePublishState(contentId: string, key: "instagram" | "facebook" | "linkedin", state: IgPublishState | FbPublishState | LiPublishState | null) {
  const row = await db.contentItem.findUnique({ where: { id: contentId }, select: { platformPayload: true } });
  const payload = parseJson<Record<string, unknown>>(row?.platformPayload ?? "{}", {});
  if (state) payload[key] = state;
  else delete payload[key];
  await db.contentItem.update({ where: { id: contentId }, data: { platformPayload: toJson(payload) } });
}

/** The post's media as LinkedIn gets it: the alt text goes with the first image. */
function linkedInMedia(item: ContentItem, assets: Awaited<ReturnType<typeof postMedia>>) {
  return assets.map((a, i) => ({ storagePath: a.storagePath, mimeType: a.mimeType, altText: i === 0 ? item.altText || undefined : undefined }));
}

const linkedInState = (item: ContentItem) => parseLiPublishState(parseJson<Record<string, unknown>>(item.platformPayload, {}).linkedin, item.id);

const fromLinkedIn = (err: LinkedInError) => new PublishError(err.message, err.retryable, `linkedin_${err.kind}`, err.retryAfterMs);

/**
 * Publishes one content item. Must only be called by the job runner. Its state guard lets only one job
 * start publishing a post at its scheduled time, but a retry after an error, a cut-off run, or a failed
 * database write after a successful post calls this again. Every adapter saves its progress on the post
 * and checks it first, so none posts twice. Instagram and Facebook can look for a post whose answer was
 * lost (while a reel is processing, or a video upload Facebook didn't answer may still appear, they make
 * the job wait with JobDeferred instead of uploading again). LinkedIn can't list a member's posts: a post
 * it confirmed is recorded, and one sent but never confirmed stops for a person to check. LinkedIn's
 * check comes first, before the account, route and token checks, so none of those can hide it.
 *
 * `recoverOnly`: the run was held up for hours (the scheduler or the database was down) while this post
 * was mid-publish. Only an earlier attempt that went live is recorded; nothing new is sent, so the post
 * neither goes out late nor twice. Reminders and demo accounts have no earlier attempt to find.
 */
export async function publishContent(account: SocialAccount, item: ContentItem, idempotencyKey: string, opts: { recoverOnly?: boolean } = {}): Promise<PublishOutcome> {
  const recoverOnly = opts.recoverOnly ?? false;
  const assets = await postMedia(item);
  const text = composeCaption({ hook: item.hook, caption: item.caption, cta: item.cta, hashtags: stringList(item.hashtags) });
  if (account.platform === "linkedin") {
    let settled: ReturnType<typeof earlierAttempt>;
    try {
      settled = earlierAttempt({ account, text, media: linkedInMedia(item, assets), state: linkedInState(item), recoverOnly });
    } catch (err) {
      if (err instanceof LinkedInError) throw fromLinkedIn(err);
      throw err;
    }
    if (settled?.kind === "published") return { kind: "published", platformPostId: settled.urn, url: settled.url, simulated: false };
    if (settled) return settled;
  }
  const route = publishRouteFor(account, item.format, assets);
  if (route.mode === "blocked") throw new PublishError(route.reason, false, "account_disconnected");
  if (recoverOnly && route.mode !== "direct") return { kind: "not_published" };
  if (route.mode === "reminder") return { kind: "reminder", reason: route.reason };
  if (route.mode === "simulated") {
    return { kind: "published", platformPostId: `demo_${idempotencyKey.slice(-12)}`, url: null, simulated: true };
  }
  let token: string;
  try {
    token = await ensureAccessToken(account);
  } catch (err) {
    throw new PublishError(err instanceof Error ? err.message : "Access expired. Reconnect the account.", false, "token_expired");
  }

  switch (account.platform as PlatformId) {
    case "linkedin": {
      try {
        const result = await publishToLinkedIn({
          account,
          token,
          contentId: item.id,
          text,
          media: linkedInMedia(item, assets),
          state: linkedInState(item),
          saveState: (state) => savePublishState(item.id, "linkedin", state),
          recoverOnly,
        });
        if (result.kind === "not_published") return result;
        return { kind: "published", platformPostId: result.urn, url: result.url, simulated: false };
      } catch (err) {
        if (err instanceof LinkedInError) throw fromLinkedIn(err);
        throw err;
      }
    }
    case "instagram": {
      const media = assets;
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
          recoverOnly,
        });
        if (result.kind === "not_published") return result;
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
      const media = assets.map((a) => ({ id: a.id, storagePath: a.storagePath, mimeType: a.mimeType, sizeBytes: a.sizeBytes, fileName: a.fileName }));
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
          recoverOnly,
        });
        if (result.kind === "not_published") return result;
        // A video upload Facebook didn't answer isn't on the Page yet: look again later, without using up a retry.
        if (result.kind === "waiting") throw new JobDeferred("Looking for the video Facebook didn't confirm. It isn't on the Page yet.", result.retryInMs, result.since);
        return { kind: "published", platformPostId: result.postId, url: result.url, simulated: false };
      } catch (err) {
        if (!(err instanceof FacebookError)) throw err;
        if (err.kind === "auth") await markExpired(account, "Facebook no longer accepts this connection. Reconnect the Page to keep publishing.");
        throw new PublishError(err.message, err.retryable, `facebook_${err.kind}`, err.retryAfterMs);
      }
    }
    default:
      // Other adapters are added here once verified in the platform's sandbox/review.
      return { kind: "reminder", reason: "This platform adapter is not enabled yet." };
  }
}
