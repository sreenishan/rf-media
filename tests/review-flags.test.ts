import { describe, expect, it } from "vitest";
import { currentFlags } from "@/lib/ai/review";

describe("AI review flags after the post is edited", () => {
  const flags = [
    "[add metric] placeholder needs actual reduction figure",
    "[add client quote] placeholder needs authentic client statement",
    "Check this stock or scarcity: “limited time” wasn't in your brief or brand profile. Remove it or confirm it's true.",
    "Insert specific dates or time slots for the consultation in place of the placeholder.",
    "Offline template: replace the [bracketed placeholders] with real details before publishing.",
    "Mentions a hospital partner: confirm you have permission.",
  ];

  it("keeps every flag while the text it is about is still there", () => {
    const text = "For a Limited Time: [add client quote] cut charting by [add metric]. [add the details]";
    expect(currentFlags(flags, text)).toEqual(flags);
  });

  it("drops flags about placeholders and phrases that were edited away", () => {
    const text = "Charting takes up time that care teams would rather spend with patients.";
    expect(currentFlags(flags, text)).toEqual(["Mentions a hospital partner: confirm you have permission."]);
  });

  it("keeps a flag while any of its placeholders is left", () => {
    expect(currentFlags(["[add metric] and [add date] are missing"], "Results: [add date]")).toHaveLength(1);
  });
});
