import { LogoMark } from "@/components/logo";
import { BRAND } from "@/lib/brand";

/** Plays once per browser session: later visits (and reduced motion) skip straight to the page. */
const SCRIPT = `try{if(sessionStorage.getItem("mk-intro"))document.documentElement.classList.add("mk-intro-seen");else sessionStorage.setItem("mk-intro","1")}catch(e){document.documentElement.classList.add("mk-intro-seen")}`;

/**
 * Brief logo reveal on the landing page. Pure CSS: it never blocks clicks (pointer-events: none),
 * finishes within about a second, and the hero entrance waits for it (see .mk-has-intro).
 */
export function Intro() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />
      <div className="mk-intro" aria-hidden>
        <div className="flex items-center gap-3.5">
          <span className="mk-intro-mark">
            <LogoMark className="size-12 rounded-2xl shadow-[0_0_60px_-6px_rgb(124_58_237/0.7)] [&_svg]:size-7" />
          </span>
          <span className="mk-intro-word text-[28px] font-semibold tracking-[-0.03em] text-fg">{BRAND.name}</span>
        </div>
      </div>
    </>
  );
}
