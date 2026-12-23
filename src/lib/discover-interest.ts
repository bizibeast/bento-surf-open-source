import type { CreatorDiscoverContext } from "./content-discovery.functions";
import { isTrustedBrainItem } from "./content-brain-evidence";

export const subjects = {
  productivity:
    /\b(?:productivity|productive|deep work|time (?:management|blocking)|get more done|procrastinat\w*|stay focused|focus better|improve (?:your )?focus|distractions?|daily routine|work smarter|second brain|note.taking|task management|stop wasting time|organize your|10x your output)\b/i,
  growth:
    /\b(?:self[ -]?(?:growth|development|improvement|discipline|confidence|esteem|awareness|doubt)|personal (?:growth|development)|habits?|discipline|mindset|overthinking|change your life|better version of yourself|build confidence|mental clarity|burnout|motivation|stay consistent|life lessons|reinvent yourself|your potential|change my life|become confident)\b/i,
  video:
    /\b(?:seedance|video(?:s| editing| generation)?|filmmak\w*|vfx|animation|cinematic|veo|sora|kling|capcut|reels?|motion design)\b/i,
  automation:
    /\b(?:agent(?:ic|s)?|automation|automate\w*|workflows?|mcp|n8n|zapier|computer use)\b/i,
  coding:
    /\b(?:code|coding|codex|developer\w*|github|open.source|programming|typescript|cursor|software|prototype)\b/i,
  distribution:
    /\b(?:reels?|creators?|audience|algorithm|social media|marketing|engagement|subscribers|moneti[sz]\w*|distribution|reach|followers|shorts)\b/i,
  startups: /\b(?:founders?|startup\w*|bootstrapp\w*|saas|acquisition|launch|entrepreneur\w*)\b/i,
  ai: /\b(?:ai|llms?|artificial intelligence|machine learning|chatgpt|openai|claude|gemini|codex|seedance|gpt[\d.]*|anthropic|midjourney|generative)\b/i,
};
export type Subject = keyof typeof subjects;
export const subjectNames: Record<Subject, string> = {
  productivity: "productivity",
  growth: "self-growth",
  video: "video creation",
  automation: "automation",
  coding: "software development",
  distribution: "audience growth",
  startups: "startups",
  ai: "AI",
};
export function interestWeights(context: CreatorDiscoverContext) {
  const weights = new Map<Subject, number>();
  const add = (text: string, score: number) => {
    for (const key of Object.keys(subjects) as Subject[])
      if (subjects[key].test(text)) weights.set(key, (weights.get(key) || 0) + score);
  };
  add(context.profile.nicheKeywords.join(" "), 8);
  for (const topic of context.research?.topics || []) add(topic, 2);
  if (context.useBrainContext !== false) {
    for (const x of context.brainItems.filter(isTrustedBrainItem).slice(0, 25)) {
      add(x.title + " " + (x.tags || []).join(" "), 1.5);
      if (["profile", "story", "inspiration"].includes(x.kind))
        add((x.content || "").slice(0, 600), 0.75);
    }
  }
  for (const c of context.creators || []) add(c.topics || "", 3);
  for (const item of context.feedbackSeeds.slice(0, 12))
    add(item.title + " " + item.summary.slice(0, 240), 3);
  const seen = new Set<string>();
  for (const item of context.insights.slice(0, 40)) {
    const key = item.caption?.trim().toLowerCase().slice(0, 100);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    add(item.caption!.slice(0, 320), 1);
  }
  return weights;
}
export function interestMatch(
  source: {
    title: string;
    summary: string;
    platform?: string;
    stats?: { views?: number | null; likes?: number | null; comments?: number | null };
  },
  weights: Map<Subject, number>,
) {
  const prose = (source.title + " " + source.summary.slice(0, 450)).replace(
    /https?:\/\/\S+|[#@]\S+/g,
    " ",
  );
  const topics = [...weights]
    .filter(([key]) => subjects[key].test(prose))
    .sort((a, b) => b[1] - a[1]);
  const specific = topics.filter(([k]) => k !== "ai");
  const spam =
    /\b(?:follow for follow|earn money fast|easy money|passive income|guaranteed income|dm for price|link in my bio|comment .{0,18}(?:send|dm))\b/i.test(
      prose,
    );
  const noTraction =
    source.platform === "Instagram" &&
    source.stats?.likes === 0 &&
    !source.stats?.comments &&
    !source.stats?.views;
  // Prefer a concrete technique that combines interests over broad industry news.
  const practical =
    /\b(?:how (?:to|i|we)|tutorial|breakdown|step.by.step|behind the scenes|before and after|workflow|walkthrough|built|prototype|open.source|prompt|editing|vfx)\b/i.test(
      prose,
    );
  const applied = topics.some(([key]) => key === "ai") && specific.length > 0;
  return {
    score:
      (practical && specific.length ? 8 : 0) +
      (applied ? 6 : 0) +
      specific.slice(0, 3).reduce((sum, [, n]) => sum + Math.min(Math.sqrt(n) * 3, 15), 0) -
      (spam ? 13 : 0) -
      (noTraction ? 12 : 0),
    reason: specific.length
      ? "Matches your focus on " +
        specific
          .slice(0, 2)
          .map(([key]) => subjectNames[key])
          .join(" and ") +
        "."
      : null,
  };
}
