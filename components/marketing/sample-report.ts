/**
 * Sample report data for a fictional business ("Crumb & Co. Bakery"), shared by the landing page's
 * report preview and analytics showcase so they always agree. Everything here is illustrative, not customer data.
 */
export const components = [
  { name: "Profile completeness", score: 70, weight: 15, note: "Bio states the offer; no booking link in bio." },
  { name: "Posting consistency", score: 55, weight: 20, note: "11 posts in 30 days; three gaps longer than 5 days." },
  { name: "Engagement quality", score: 72, weight: 25, note: "Median engagement rate 3.9% across 24 posts." },
  { name: "Format mix", score: 60, weight: 15, note: "78% single images; 2 Reels in 90 days." },
  { name: "Content pillar balance", score: 64, weight: 15, note: "Offers make up 45% of posts." },
  { name: "Conversion path", score: 40, weight: 10, note: "No tracked link or clear call to action in 19 of 24 captions." },
];
export const overall = Math.round(components.reduce((s, c) => s + (c.score * c.weight) / 100, 0));

export const strengths = [
  { title: "Behind-the-scenes posts outperform", evidence: "6 posts · median engagement 5.8% vs 3.9% overall" },
  { title: "Consistent visual identity", evidence: "Brand colours appear in 20 of 24 recent posts" },
];

export const opportunities = [
  { title: "Add a booking link and call to action to your bio", evidence: "Profile has no destination link; 0 tracked clicks in 30 days", priority: "High", effort: "Low", confidence: "High" },
  { title: "Test two Reels per week for four weeks", evidence: "Both Reels reached 2.1× the median reach of images (small sample: 2 posts)", priority: "Medium", effort: "Medium", confidence: "Low" },
  { title: "Reduce offer-only posts to about 1 in 4", evidence: "Offer posts: median engagement 2.4% vs 4.6% for other pillars (11 vs 13 posts)", priority: "Medium", effort: "Low", confidence: "Medium" },
];

export const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// Same 12-hour labels as the in-app Best time page. Non-breaking spaces so narrow columns wrap only after the en dash.
export const windows = ["6–9 am", "9 am–12 pm", "12–3 pm", "3–6 pm", "6–9 pm", "9 pm–12 am"];
// Thursday × 6–9 pm, the slot the callout recommends.
export const recommended = { day: 3, window: 4 };
// Relative engagement index (1.0 = median), null = not enough posts.
export const heat: (number | null)[][] = [
  [null, 0.8, 0.9, null, 1.1, null],
  [null, 0.9, 1.0, 0.8, 1.2, null],
  [0.7, 1.0, null, 0.9, 1.3, 0.9],
  [null, 1.1, 1.0, null, 1.5, 1.0],
  [null, 0.8, 0.9, 1.0, 1.2, null],
  [0.9, 1.3, 1.2, null, 1.1, null],
  [null, 1.2, 1.0, null, 0.9, null],
];

export const plan = [
  ["Mon", "instagram", "Education", "Carousel", "3 mistakes when choosing a cake for a party"],
  ["Tue", "facebook", "Community", "Post", "Ask: what's your go-to weekend treat?"],
  ["Wed", "instagram", "Behind the scenes", "Reel", "6 AM: how our sourdough is made"],
  ["Thu", "instagram", "Product & services", "Reel", "Custom cake ordering, step by step"],
  ["Fri", "linkedin", "Behind the scenes", "Post", "We're hiring: morning baker"],
  ["Sat", "instagram", "Offers", "Post", "Weekend combo — [add real offer details]"],
  ["Sun", "facebook", "Customer proof", "Post", "[Share a real review, with permission]"],
];

