"use client";

import * as React from "react";
import { getPlatform } from "@/lib/platforms";
import { cn } from "@/lib/utils";
import { PlatformIcon } from "@/components/domain";

/**
 * The account's profile picture with a small platform badge. Falls back to the platform monogram
 * when there's no picture or it fails to load (platform image URLs can expire).
 */
export function AccountAvatar({ platform, imageUrl, name, size = "lg" }: { platform: string; imageUrl: string | null; name: string; size?: "md" | "lg" }) {
  const [failed, setFailed] = React.useState(false);
  if (!imageUrl || failed) return <PlatformIcon platform={platform} size={size} />;
  const p = getPlatform(platform);
  const dims = size === "lg" ? "size-9" : "size-7";
  return (
    <span className={cn("relative inline-flex shrink-0", dims)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- remote platform CDN image, varies per account */}
      <img src={imageUrl} alt={`${name} profile picture`} className={cn("rounded-full object-cover ring-1 ring-border", dims)} referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(true)} />
      <span
        className="absolute -right-1 -bottom-1 inline-flex size-4 items-center justify-center rounded-[4px] text-[7px] font-bold text-white ring-2 ring-surface"
        style={{ backgroundColor: p.color }}
        aria-hidden
      >
        {p.monogram}
      </span>
    </span>
  );
}
