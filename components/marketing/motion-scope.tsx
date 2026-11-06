"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

const REDUCED = "(prefers-reduced-motion: reduce)";

/** Inline script for the marketing layout: enables reveal styles before first paint (never under reduced motion). */
export const MOTION_SCRIPT = `try{if(!matchMedia("${REDUCED}").matches)document.documentElement.classList.add("mk-motion")}catch(e){}`;

function inViewport(el: Element) {
  const r = el.getBoundingClientRect();
  return r.top < window.innerHeight && r.bottom > 0;
}

function formatCount(value: number, el: HTMLElement) {
  const decimals = Number(el.dataset.decimals ?? 0);
  const n = new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
  return `${el.dataset.prefix ?? ""}${n}${el.dataset.suffix ?? ""}`;
}

function runCount(el: HTMLElement) {
  const target = Number(el.dataset.count);
  const final = el.dataset.final ?? el.textContent ?? "";
  const duration = Number(el.dataset.duration ?? 1600);
  const start = performance.now();
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    if (t < 1) {
      el.textContent = formatCount(target * eased, el);
      requestAnimationFrame(tick);
    } else {
      el.textContent = final;
    }
  };
  requestAnimationFrame(tick);
}

/**
 * The marketing site's only motion controller. Server-rendered markup opts in with attributes:
 *   data-reveal[="fade|scale|left|right|tilt"]  fades/moves in once when scrolled into view
 *   data-anim                                     marks a container in view (children use .mk-draw, .mk-grow-x, .mk-stagger…)
 *   data-count="48.2" data-decimals data-prefix data-suffix   counts up from 0 when visible
 *   data-live                                     pauses looping animations while off-screen
 *   .mk-spot                                      follows the pointer with a soft light
 * It writes attributes and text directly (no React state), so nothing re-renders.
 */
export function MotionScope() {
  const pathname = usePathname();

  React.useLayoutEffect(() => {
    const root = document.documentElement;
    const reduced = window.matchMedia(REDUCED).matches;
    // After a client-side navigation the inline script didn't run: enable motion now, but show
    // what's already on screen immediately so nothing flashes.
    if (!reduced && !root.classList.contains("mk-motion")) {
      document.querySelectorAll<HTMLElement>("[data-reveal]:not([data-in]),[data-anim]:not([data-in])").forEach((el) => {
        if (inViewport(el)) el.dataset.in = "";
      });
      root.classList.add("mk-motion");
    }
    const motion = root.classList.contains("mk-motion");

    const revealIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          (e.target as HTMLElement).dataset.in = "";
          revealIo.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    document.querySelectorAll<HTMLElement>("[data-reveal]:not([data-in]),[data-anim]:not([data-in])").forEach((el) => {
      if (motion) revealIo.observe(el);
      else el.dataset.in = "";
    });

    const countIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          countIo.unobserve(e.target);
          runCount(e.target as HTMLElement);
        }
      },
      { threshold: 0.6 },
    );
    if (motion) {
      document.querySelectorAll<HTMLElement>("[data-count]:not([data-final])").forEach((el) => {
        el.dataset.final = el.textContent ?? "";
        // Already on screen and already shown: keep the real number rather than flashing back to 0.
        const container = el.closest("[data-reveal],[data-anim]");
        if (inViewport(el) && (!container || container.hasAttribute("data-in"))) return;
        el.textContent = formatCount(0, el);
        countIo.observe(el);
      });
    }

    const liveIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) (e.target as HTMLElement).dataset.live = e.isIntersecting ? "on" : "off";
      },
      { rootMargin: "120px 0px" },
    );
    document.querySelectorAll<HTMLElement>("[data-live]").forEach((el) => liveIo.observe(el));

    return () => {
      revealIo.disconnect();
      countIo.disconnect();
      liveIo.disconnect();
    };
  }, [pathname]);

  React.useEffect(() => {
    // Pointer light on .mk-spot cards: one delegated listener, updated at most once per frame.
    let frame = 0;
    let last: PointerEvent | null = null;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      last = e;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const card = (last?.target as Element | null)?.closest?.(".mk-spot") as HTMLElement | null;
        if (!card || !last) return;
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${last.clientX - r.left}px`);
        card.style.setProperty("--my", `${last.clientY - r.top}px`);
      });
    };
    // In-page links (#how-it-works) scroll smoothly, without changing how the browser scrolls otherwise.
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href^="#"]') as HTMLAnchorElement | null;
      if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      const id = decodeURIComponent(a.getAttribute("href")!.slice(1));
      const target = id ? document.getElementById(id) : null;
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: window.matchMedia(REDUCED).matches ? "auto" : "smooth", block: "start" });
      history.replaceState(null, "", `#${id}`);
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("click", onClick);
    // The landing intro plays once per session, including when the home page is reached by an
    // in-app navigation (where its inline script doesn't run).
    const introDone = window.setTimeout(() => {
      document.documentElement.classList.add("mk-intro-seen");
      try {
        sessionStorage.setItem("mk-intro", "1");
      } catch {
        // Storage blocked: the class above still stops it replaying on this page view.
      }
    }, 1200);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("click", onClick);
      cancelAnimationFrame(frame);
      window.clearTimeout(introDone);
    };
  }, []);

  return null;
}
