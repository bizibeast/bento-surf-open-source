import { freeFirstDiscoverSearch, publicSearchLeads } from "./content-discover-free-search.server";
/* eslint-disable @typescript-eslint/no-explicit-any -- Shared brief table ships with its migration. */
import { serverSha256 } from "./server-sha256.server";
import { fetchSocialSearch, socialSearchPlatforms } from "./content-social-search.server";
import { enrichContentSources } from "./content-source-enrichment.server";
import { subjects } from "./discover-interest";
import { discoverTopicMatches, isDiscoverSubjectTopic } from "./content-discover-personalization";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { reserveBrightDataSeoRequest } from "./seo-bright-data.server";
import { sourceFreshnessTier, sourcePublicationTime } from "./content-source-recency";
import { evaluateDiscoverQuality } from "./content-discover-quality";
import { discoverPostKey } from "./content-discover-identity";

export const DISCOVER_BRIEF_VERSION = "social-v19";
export const DISCOVER_PROGRESS_WARNING =
  "Checking remaining sources. New posts appear as they are verified.";
import {
  dedupeSourceItems,
  fetchHackerNewsStories,
  fetchNewsStories,
  fetchRedditStories,
  fetchYouTubeStories,
  type ContentSourceItem,
} from "./content-sources.server";

export type TrendBriefInput = {
  nicheKeywords: string[];
  creatorNames?: string[];
  language: string;
  region: string;
  date: string;
  forceRefresh?: boolean;
};

export type TrendBrief = TrendBriefInput & {
  id: string;
  nicheKey: string;
  items: ContentSourceItem[];
  warnings: string[];
  allSourcesFailed?: boolean;
};

export type TrendBriefDependencies = {
  readBrief(
    input: TrendBriefInput & { nicheKey: string },
  ): Promise<(TrendBrief & { expiresAt?: string }) | null>;
  fetchSources(
    input: TrendBriefInput,
    onBatch?: (items: ContentSourceItem[]) => void,
  ): Promise<PromiseSettledResult<ContentSourceItem[]>[]>;
  saveBrief(
    input: Omit<TrendBrief, "id">,
    options?: { onlyIfMissing?: boolean },
  ): Promise<TrendBrief>;
  enrichSources?: typeof enrichContentSources;
};

export function normalizeNicheKey(keywords: string[], creatorNames: string[] = []) {
  const normalized = [
    ...new Set(keywords.map((keyword) => keyword.trim().toLowerCase()).filter(Boolean)),
  ]
    .sort()
    .join("|");
  const references = [
    ...new Set(creatorNames.map((name) => name.trim().toLowerCase()).filter(Boolean)),
  ]
    .sort()
    .join("|");
  if (!normalized) return "";
  const key = `${DISCOVER_BRIEF_VERSION}:${normalized}${references ? `:creators:${references}` : ""}`;
  const characters = Array.from(key);
  if (characters.length <= 500) return key;
  // Hash the complete direction before truncation, including the far end of creator lists.
  const digest = serverSha256(key).toString("hex");
  return `${characters.slice(0, 500 - digest.length - 1).join("")}:${digest}`;
}

const BROAD_TOPICS = new Set([
  "strategy",
  "hustle",
  "journey",
  "content",
  "growth",
  "tips",
  "style",
]);
const DOCUMENT_METADATA_TOPIC =
  /^(?:factual[- ]correction|correction|ownership|profile|instruction|writing[- ]voice|brand[- ]voice)$/i;
function hasStartupDirection(keywords: string[]) {
  return keywords.some((topic) =>
    /\b(startups?|founders?|entrepreneurs?|bootstrapp\w*|saas|venture capital)\b/i.test(topic),
  );
}

function contextualDiscoverTopic(topic: string, keywords: string[]) {
  return /^fund[ -]?raising$/i.test(topic.trim()) && hasStartupDirection(keywords)
    ? "startup fundraising"
    : topic;
}

function focusedTopics(keywords: string[]) {
  const focused = keywords.filter(
    (topic) =>
      !BROAD_TOPICS.has(topic.toLowerCase().trim()) &&
      isDiscoverSubjectTopic(topic) &&
      !DOCUMENT_METADATA_TOPIC.test(topic.trim()),
  );
  return focused.map((topic) => contextualDiscoverTopic(topic, keywords));
}

export function isAiBuildingTopic(topic: string) {
  return /^(ai building|building (?:with )?ai|building ai tools)$/i.test(topic.trim());
}
export function discoverSearchQuery(keywords: string[]) {
  const anchor = focusedTopics(keywords)[0]?.replace(/["()]/g, " ").trim();
  return keywords
    .filter((topic) => !DOCUMENT_METADATA_TOPIC.test(topic.trim()))
    .slice(0, 8)
    .map((topic) => contextualDiscoverTopic(topic, keywords))
    .map((topic) =>
      anchor && BROAD_TOPICS.has(topic.toLowerCase().trim()) && topic !== anchor
        ? `("${anchor}" "${topic.replace(/["()]/g, " ").trim()}")`
        : topic.toLowerCase().trim() === "startup journey"
          ? '("startup journey" OR "founder story" OR "bootstrapped founder")'
          : `"${topic.replace(/["()]/g, " ").trim()}"`,
    )
    .join(" OR ");
}

export function sourceMatchesDiscoverNiche(
  source: Pick<
    ContentSourceItem,
    "title" | "summary" | "instagramTopHashtag" | "instagramRecentHashtag"
  >,
  keywords: string[],
) {
  const normalize = (value: string) =>
    value
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\bstand[ -]+up\b/g, "standup");
  const tag = source.instagramTopHashtag || source.instagramRecentHashtag;
  const text = normalize(`${source.title} ${source.summary} ${tag ? "#" + tag : ""}`);
  const prose = text.replace(/(?:^|\s)#[\p{L}\p{N}_]+/gu, " ");
  // Role labels in fictional twist stories are not evidence of a business topic.
  // Keep fiction/storytelling niches available; this guard targets business feeds.
  const businessNiche = keywords.some((topic) =>
    /\b(startups?|founders?|entrepreneurs?|business|saas|ai|artificial intelligence|technology|product management)\b/i.test(
      topic,
    ),
  );
  const fictionNiche = keywords.some(
    (topic) =>
      /\b(fiction|drama|creative writing|short stories|moral stories)\b/i.test(topic) ||
      (!businessNiche && /\bstorytelling\b/i.test(topic)),
  );
  const explicitFiction =
    /\b(fiction(?:al)? (?:story|tale|drama)|moral story|inspirational story|short drama)\b/i.test(
      prose,
    );
  const genericRichRole =
    /\b(?:rich|wealthy|billionaire|millionaire|ruthless|arrogant)(?:\s+(?:rich|wealthy|billionaire|millionaire|ruthless|arrogant))?\s+(?:ceo|boss|founder|businessman|businesswoman)\b/i.test(
      source.title,
    );
  const humiliation = /\b(?:humiliat\w*|mock\w*|insult\w*|belittl\w*)\b/i.test(source.title);
  const dramaticReveal =
    /\b(?:then|until|secret|secretly|really owned|real owner|turns? out)\b/i.test(source.title);
  const educationalTool =
    /\b(?:how to|tutorial|guide|demo|build|building|code|prompt)\b/i.test(prose) &&
    /\b(?:ai|app|tool|code|prompt|model|software)\b/i.test(source.title);
  if (
    !fictionNiche &&
    ((explicitFiction && !educationalTool) || (genericRichRole && humiliation && dramaticReveal))
  )
    return false;
  // Fundraising also means election campaigns, charity appeals and game streams.
  // In a startup direction it needs capital-raising context, even when generic
  // business/AI words or hashtags appear elsewhere in the description.
  const startupFundraising =
    /\b(startups?|entrepreneurs?|venture capital|angel investors?|seed (?:round|funding)|series [a-f]|pitch decks?|funding rounds?|saas|bootstrapp\w*)\b/i;
  const otherFundraisingDirection = keywords.some((topic) =>
    /\b(politic\w*|elections?|charit\w*|non[ -]?profits?|donations?|gaming)\b/i.test(topic),
  );
  if (
    hasStartupDirection(keywords) &&
    !otherFundraisingDirection &&
    /\bfund[ -]?rais\w*\b/i.test(prose) &&
    !startupFundraising.test(prose)
  )
    return false;

  const proseWords = prose.match(/[\p{L}\p{N}]+/gu) || [];
  const words: string[] = text.match(/[\p{L}\p{N}]+/gu) || [];
  return focusedTopics(keywords).some((topic) => {
    const terms = (normalize(topic).match(/[\p{L}\p{N}]+/gu) || []).filter(
      (term) => term.length > 1 && !BROAD_TOPICS.has(term),
    );
    if (!terms.length) return false;
    // Match concrete skills in the headline and opening, not keyword lists in video footers.
    const lead = normalize(source.title + " " + source.summary.slice(0, 200)).replace(
      /https?:\/\/\S+|[#@]\S+/g,
      " ",
    );
    if (
      /^(?:self[ -]?(?:growth|development|improvement)|personal (?:development|growth))$/i.test(
        topic,
      )
    )
      return (
        subjects.growth.test(lead) && !/\b(?:brand|product|image|video) consistency\b/.test(lead)
      );
    if (/^(?:productivity|deep work)$/i.test(topic))
      return (
        subjects.productivity.test(lead) &&
        !/\b(?:gifts?|gift guide|sale ends|discount code)\b/i.test(source.title)
      );
    if (normalize(topic) === "distribution" && keywords.some(isAiBuildingTopic)) {
      // A passing mention of a Reel, creator credit or follower CTA isn't
      // evidence that the post is about reaching an audience.
      return (
        /\b(?:content strategy|creator tools|creator tips|cross.posting|feed rank(?:ing)?|post insights|reach more|grow your audience|edits app|post scheduling|monetization|audience growth|grow(?:ing)? (?:on|your)|creator economy)\b/i.test(
          prose,
        ) ||
        (/\b(?:announc\w*|rolling out|rollout|introducing|launch\w*|expanding|new feature|how to|tips|tutorial|learn how|recommendations|algorithm|strateg\w*|update\w*)\b/i.test(
          prose,
        ) &&
          /\b(?:instagram|reels?|threads|facebook|youtube|tiktok|linkedin|creators?|content|subscribers|shorts|social media)\b/i.test(
            prose,
          ))
      );
    }
    if (isAiBuildingTopic(topic)) {
      if (
        /\b(?:attacked|cyberattack|weapon|lawsuit|court ruling|blackmail|celebrity gossip|gift (?:guide|ideas?|for)|data breach|encryption|cybersecurity)\b/i.test(
          source.title,
        )
      )
        return false;
      if (
        /\b(?:seedance|kling|sora|veo|claude code|codex|chatgpt|openai|gpt[- ]?\d|gemini|midjourney|anthropic|meta ai)\b/i.test(
          prose,
        ) &&
        /\b(?:video|edit\w*|generat\w*|developer\w*|tool\w*|agent\w*|coding|workflows?|voice|prompts?|design|models?|build\w*|built|creat\w*|automation|release|launch\w*)\b/i.test(
          prose,
        )
      )
        return true;
      // Short video captions often put the tool name in a tag. A tag alone
      // never qualifies a clip without a concrete creative or technical action.
      if (
        /\b(?:editing|tutorial|breakdown|workflow|prompts?|how to|built|vfx|animation|filmmaking|coding|generate|video creation)\b/i.test(
          prose,
        ) &&
        /(?:#(?:aitools|aivideo|aiediting|generativeai|aiart|aiagents|claudecode|ai)\b|\b(?:runwayml|elevenlabs|heygen|capcut|premiere pro|davinci resolve|after effects|perplexity|copilot|cursor|generative ai|ai)\b)/i.test(
          text,
        )
      )
        return true;
      const ai =
        /\b(ai|llms?|artificial intelligence|chatgpt|claude|gemini|openai|codex|gpt\d*)\b/i.test(
          prose,
        );
      const building =
        /\b(build\w*|built|creat\w*|automat\w*|cod(?:e|ing)|workflows?|agents?|tools?|apps?|develop\w*|prototype\w*|prompts?|integrat\w*)\b/i.test(
          prose,
        );
      return ai && building;
    }
    if (normalize(topic) === "startup fundraising")
      return /\bfund[ -]?rais\w*\b/i.test(prose) && startupFundraising.test(prose);
    const startupJourney = terms.length === 1 && terms[0] === "startup";
    if (terms.includes("startup")) {
      if (startupJourney) terms.push("founder", "entrepreneur", "bootstrapp");
      // A startup interest must refer to a business, not an engine or a computer.
      const business = [
        "founder",
        "entrepreneur",
        "business",
        "company",
        "companies",
        "customer",
        "revenue",
        "funding",
        "investor",
        "venture",
        "bootstrapp",
        "saas",
        "startups",
        "product",
      ];
      if (!proseWords.some((word) => business.some((context) => word.startsWith(context))))
        return false;
    }
    if (discoverTopicMatches(text, normalize(topic))) return true;
    if (terms.length > 1 && terms.join("").length >= 6 && words.includes(terms.join("")))
      return true;
    if (terms.length === 1 && terms[0] === "writing")
      return words.some((word) =>
        ["writ", "copywrit", "storytell", "newsletter"].some((term) => word.startsWith(term)),
      );
    if (startupJourney) return words.some((word) => terms.some((term) => word.startsWith(term)));
    // A compound niche needs the full subject: reef restoration isn't car restoration.
    return terms.every((term) => {
      // Match an ordinary plural topic to its exact singular noun, without
      // turning "tools" into a loose prefix that also accepts "toolbox".
      const singular =
        term.length > 4 && term.endsWith("s") && !/(?:ss|us|is)$/.test(term)
          ? term.slice(0, -1)
          : null;
      return words.some(
        (word) => word === term || word === singular || word === `${term}s` || word === `${term}es`,
      );
    });
  });
}

export function discoverSourceWarnings(
  warnings: string[],
  items: Array<{ platform?: string | null }>,
) {
  const available = new Set(items.map((item) => item.platform));
  // A result from one platform never hides another platform's failed request.
  return warnings.flatMap((warning) => {
    const separator = warning.indexOf(":");
    if (separator < 0) return [warning];
    const platforms = warning.slice(0, separator).split(" / ");
    return platforms
      .filter((platform) => !available.has(platform))
      .map((platform) => `${platform}${warning.slice(separator)}`);
  });
}

type TrendSourceDependencies = {
  search: typeof fetchSocialSearch;
  news: typeof fetchNewsStories;
  youtube: typeof fetchYouTubeStories;
  reddit: typeof fetchRedditStories;
  hackerNews: typeof fetchHackerNewsStories;
  reserveSearch: () => Promise<boolean>;
  youtubeConfigured: boolean;
};

/** One bounded batch across all platforms; at most four paid attempts, including retries. */
export async function fetchTrendSources(
  input: TrendBriefInput,
  overrides: Partial<TrendSourceDependencies> = {},
  onBatch?: (items: ContentSourceItem[]) => void,
): Promise<PromiseSettledResult<ContentSourceItem[]>[]> {
  let sharedLinks: ReturnType<typeof publicSearchLeads> | undefined;
  const dependencies: TrendSourceDependencies = {
    search: (searchInput, options) =>
      freeFirstDiscoverSearch(
        searchInput,
        {
          ...options,
          matches: (item) => sourceMatchesDiscoverNiche(item, input.nicheKeywords),
          onVerified: onBatch,
        },
        (sharedLinks ??= publicSearchLeads(
          searchInput.query,
          input.creatorNames?.[0],
          input.language,
          options || {},
        )),
      ),
    news: fetchNewsStories,
    youtube: (query, options) => {
      if (!process.env.YOUTUBE_API_KEY?.trim())
        throw new Error("Official YouTube search is not configured.");
      return fetchYouTubeStories(query, options);
    },
    reddit: fetchRedditStories,
    hackerNews: fetchHackerNewsStories,
    youtubeConfigured: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
    reserveSearch: () =>
      reserveBrightDataSeoRequest(process.env, new Date().toISOString().slice(0, 7)),
    ...overrides,
  };
  const signal = AbortSignal.timeout(28_000);
  let reserved = 0;
  const reserve = async () => {
    // Reserve before awaiting the shared database counter to make concurrent requests safe.
    if (reserved >= 4 || signal.aborted) return false;
    reserved++;
    return dependencies.reserveSearch();
  };
  const references = (input.creatorNames || [])
    .slice(0, 3)
    .map((name) => `"${name.replace(/["()]/g, " ").trim()}"`)
    .filter((name) => name !== '""');
  const query = [discoverSearchQuery(input.nicheKeywords), ...references].join(" OR ");
  const topics = focusedTopics(input.nicheKeywords)
    .slice(0, 4)
    .map((topic) =>
      topic.toLowerCase() === "startup journey"
        ? "startup founder"
        : topic.replace(/["()|]/g, " ").trim(),
    );
  const topicQuery = topics.map((topic) => `"${topic}"`).join(" OR ");
  const youtubeQuery = topics
    .flatMap((t) => (isAiBuildingTopic(t) ? ["building with AI", "AI tools", "AI agents"] : [t]))
    .map((topic) => `"${topic}"`)
    .join(" | ");
  const named = async (name: string, fetchSource: () => Promise<ContentSourceItem[]>) => {
    try {
      const items = await fetchSource();
      onBatch?.(items);
      return items;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Request failed.";
      console.warn("Discover source failed", { source: name, reason });
      throw new Error(`${name}: ${reason}`);
    }
  };
  // Use native YouTube discovery before spending scarce SERP requests there.
  // All six remaining networks participate within the same four-attempt ceiling.
  const youtube = named("YouTube", () =>
    dependencies.youtube(youtubeQuery, {
      limit: 50,
      windowDays: 30,
      signal,
      language: input.language,
      region: input.region,
    }),
  );
  const hasMatch = async (request: Promise<ContentSourceItem[]>) =>
    (await request.catch(() => [])).some(
      (item) =>
        evaluateDiscoverQuality(item).eligible &&
        sourceMatchesDiscoverNiche(item, input.nicheKeywords),
    );
  const platformGroups = [[0], [2], [3, 4], [5, 6]];
  const socialRequests = platformGroups.map(async (indices, index) => {
    if (index === 1 && (!dependencies.youtubeConfigured || !(await hasMatch(youtube))))
      indices.push(1);

    const sources = indices.map((index) => socialSearchPlatforms[index]);
    return named(sources.map((source) => source.platform).join(" / "), () =>
      dependencies.search(
        {
          query,
          group: sources.map((source) => source.group).join(" OR "),
          language: input.language,
          region: input.region,
          windowDays: 30,
          limit: 40,
        },
        { reserve, signal },
      ),
    );
  });
  const results = await Promise.allSettled([
    ...socialRequests,
    named("News", () =>
      dependencies.news(topicQuery, {
        limit: 25,
        signal,
        language: input.language,
        region: input.region,
      }),
    ),
    youtube,
  ]);
  // Prefer official APIs for dates and statistics when both find the same post.
  return [...results.slice(socialRequests.length), ...results.slice(0, socialRequests.length)];
}

const defaultDependencies: TrendBriefDependencies = {
  enrichSources: enrichContentSources,
  async readBrief(input) {
    const { data, error } = await (supabaseAdmin as any)
      .from("content_trend_briefs")
      .select("*")
      .eq("niche_key", input.nicheKey)
      .eq("language", input.language)
      .eq("region", input.region)
      .lte("brief_date", input.date)
      .gte("fetched_at", new Date(Date.now() - 24 * 60 * 60_000).toISOString())
      .order("brief_date", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error("The niche brief could not be loaded.");
    if (!data) return null;
    return {
      id: data.id,
      nicheKey: data.niche_key,
      nicheKeywords: input.nicheKeywords,
      language: data.language,
      region: data.region,
      date: data.brief_date,
      expiresAt: data.expires_at,
      items: data.items,
      warnings: data.warnings,
    };
  },
  fetchSources: (input, onBatch) => fetchTrendSources(input, {}, onBatch),
  async saveBrief(input, options) {
    const db = supabaseAdmin as any;
    let { data, error } = await db
      .from("content_trend_briefs")
      .upsert(
        {
          niche_key: input.nicheKey,
          language: input.language,
          region: input.region,
          brief_date: input.date,
          items: input.items,
          warnings: input.warnings,
          fetched_at: new Date().toISOString(),
          expires_at: new Date(
            Date.now() +
              (input.warnings.length ||
              !input.items.some((item) => evaluateDiscoverQuality(item).eligible)
                ? 10 * 60_000
                : 6 * 60 * 60_000),
          ).toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          onConflict: "niche_key,language,region,brief_date",
          ignoreDuplicates: options?.onlyIfMissing === true,
        },
      )
      .select("id")
      .maybeSingle();
    if (!error && !data && options?.onlyIfMissing) {
      ({ data, error } = await db
        .from("content_trend_briefs")
        .select("id")
        .eq("niche_key", input.nicheKey)
        .eq("language", input.language)
        .eq("region", input.region)
        .eq("brief_date", input.date)
        .maybeSingle());
    }
    if (error || !data) throw new Error("The niche brief could not be saved.");
    return { id: data.id, ...input };
  },
};

/** Public-page enrichment can fill gaps, but never erase native API observations. */
function mergeSourceEnrichment(
  source: ContentSourceItem,
  enriched?: ContentSourceItem,
): ContentSourceItem {
  if (!enriched) return source;
  const primary = source.kind === "social_search" ? enriched : source;
  const secondary = source.kind === "social_search" ? source : enriched;
  const present = Object.fromEntries(
    Object.entries(primary).filter(
      ([, value]) =>
        value !== null &&
        value !== undefined &&
        value !== "" &&
        (!Array.isArray(value) || value.length > 0),
    ),
  );
  const observed = (item: ContentSourceItem) =>
    Object.fromEntries(
      Object.entries(item.stats || {}).filter(
        ([, value]) => typeof value === "number" && Number.isFinite(value) && value >= 0,
      ),
    );
  return {
    ...secondary,
    ...present,
    canonicalUrl: source.canonicalUrl,
    stats: { ...observed(secondary), ...observed(primary) },
  } as ContentSourceItem;
}

export async function getOrBuildTrendBrief(
  input: TrendBriefInput,
  dependencies: TrendBriefDependencies = defaultDependencies,
  onProgress?: (brief: TrendBrief) => Promise<void>,
): Promise<TrendBrief> {
  const nicheKey = normalizeNicheKey(input.nicheKeywords, input.creatorNames);
  if (!nicheKey) throw new Error("Add at least one niche topic before researching trends.");
  const existing = await dependencies.readBrief({ ...input, nicheKey });
  if (
    existing &&
    existing.date === input.date &&
    (!existing.expiresAt || Date.parse(existing.expiresAt) > Date.now()) &&
    existing.items.length &&
    !existing.warnings.includes(DISCOVER_PROGRESS_WARNING) &&
    !input.forceRefresh
  ) {
    const cached = {
      ...existing,
      items: existing.items.filter((item) => sourceMatchesDiscoverNiche(item, input.nicheKeywords)),
    };
    if (onProgress) await onProgress(cached);
    return cached;
  }

  const now = Math.min(Date.now(), Date.parse(`${input.date}T23:59:59.999Z`) || Date.now());
  let partialItems: ContentSourceItem[] = [];
  let previewBriefId = existing?.date === input.date ? existing.id : undefined;
  const cachedPosts = (existing?.items || []).filter((item) => {
    const observed = Date.parse(item.retrievedAt);
    return (
      observed >= now - 86_400_000 &&
      observed <= now &&
      evaluateDiscoverQuality(item, now).eligible &&
      sourceMatchesDiscoverNiche(item, input.nicheKeywords)
    );
  });
  let progress = Promise.resolve();
  const nativeEvidence = new Map<string, ContentSourceItem>();
  const verified = new Map<string, ContentSourceItem>();
  let retrievalComplete = false;
  const publishProgress = (batch: ContentSourceItem[]) => {
    if (!onProgress) return;
    const eligible = batch
      .map((item) => {
        const enriched = mergeSourceEnrichment(item, verified.get(item.canonicalUrl));
        const native = nativeEvidence.get(discoverPostKey(item));
        return native ? mergeSourceEnrichment(native, enriched) : enriched;
      })
      .filter(
        (item) =>
          // Native-backed networks must not preview weaker search metrics before
          // their native retrieval finishes. Qualified native posts still stream immediately.
          (retrievalComplete ||
            item.kind !== "social_search" ||
            !["YouTube", "Reddit", "Hacker News"].includes(item.platform || "")) &&
          sourceMatchesDiscoverNiche(item, input.nicheKeywords) &&
          evaluateDiscoverQuality(item, now).eligible,
      );
    if (!eligible.length) return;
    partialItems = dedupeSourceItems([...partialItems, ...eligible]).slice(0, 96);
    const snapshot = partialItems;
    progress = progress
      .then(async () => {
        const partial = {
          ...input,
          nicheKey,
          items: snapshot,
          warnings: [DISCOVER_PROGRESS_WARNING],
        };
        if (!previewBriefId)
          previewBriefId = (await dependencies.saveBrief(partial, { onlyIfMissing: true })).id;
        await onProgress({ ...partial, id: previewBriefId });
      })
      .catch((error) => {
        console.warn("Discover preview could not be saved", error);
      });
  };
  // Verification overlaps source retrieval. Every URL is attempted once, with
  // at most two concurrent metadata batches, 64 candidates and a shared 36-second deadline.
  const attempted = new Set<string>();
  const platformAttempts = new Map<string, number>();
  const queue: ContentSourceItem[][] = [];
  const workers: Promise<void>[] = [];
  let active = 0;
  const verificationDeadline =
    onProgress && dependencies.enrichSources ? AbortSignal.timeout(36_000) : null;
  const verifyBatch = (batch: ContentSourceItem[]) => {
    for (const item of batch)
      if (item.kind !== "social_search" && !nativeEvidence.has(discoverPostKey(item)))
        nativeEvidence.set(discoverPostKey(item), item);
    publishProgress(batch);
    if (!dependencies.enrichSources || !verificationDeadline || verificationDeadline.aborted)
      return;
    const groups = new Map<string, ContentSourceItem[]>();
    const candidates = dedupeSourceItems(batch)
      .map((item) => ({
        item,
        matches: sourceMatchesDiscoverNiche(item, input.nicheKeywords),
      }))
      .sort((a, b) => Number(b.matches) - Number(a.matches));
    for (const { item, matches } of candidates) {
      if (
        attempted.has(item.canonicalUrl) ||
        (!matches && item.kind !== "social_search") ||
        sourceFreshnessTier(item.publishedAt, now) === 0
      )
        continue;
      if (
        !["publication_unknown", "followers_unknown", "traction_unknown"].includes(
          evaluateDiscoverQuality(item, now).reason,
        )
      )
        continue;
      const key = item.platform || item.kind;
      groups.set(key, [...(groups.get(key) || []), item]);
    }
    const selected: ContentSourceItem[] = [];
    const lists = [...groups.values()];
    while (lists.some((list) => list.length) && attempted.size < 64) {
      for (const list of lists) {
        const item = list.shift();
        if (item && attempted.size < 64) {
          const platform = item.platform || item.kind;
          const count = platformAttempts.get(platform) || 0;
          if (count >= 8) continue;
          platformAttempts.set(platform, count + 1);
          attempted.add(item.canonicalUrl);
          selected.push(item);
        }
      }
    }
    for (let offset = 0; offset < selected.length; offset += 16)
      queue.push(selected.slice(offset, offset + 16));
    while (active < 2 && queue.length) {
      active++;
      workers.push(
        (async () => {
          try {
            while (queue.length && !verificationDeadline.aborted) {
              const candidates = queue.shift()!;
              const items = await dependencies.enrichSources!(candidates, {
                timeoutMs: 12_000,
                signal: verificationDeadline,
              }).catch(() => candidates);
              for (const item of items) verified.set(item.canonicalUrl, item);
              publishProgress(items);
            }
          } finally {
            active--;
          }
        })(),
      );
    }
  };
  if (onProgress && existing && cachedPosts.length) {
    // Keep the preview tied to its original brief until this refresh confirms the new set.
    progress = progress
      .then(() => onProgress({ ...existing, items: cachedPosts }))
      .catch((error) => {
        console.warn("Discover cached preview could not be saved", error);
      });
  }
  const results = await dependencies.fetchSources(input, onProgress ? verifyBatch : undefined);
  retrievalComplete = true;
  if (onProgress)
    verifyBatch(results.flatMap((result) => (result.status === "fulfilled" ? result.value : [])));
  await Promise.all(workers);
  await progress;
  // Consolidate identity-level evidence before popularity ranking. A duplicate
  // search hit must never outrank a native API's explicit zero or known date.
  const byPost = new Map<string, ContentSourceItem>();
  for (const item of results.flatMap((result) =>
    result.status === "fulfilled" ? result.value : [],
  )) {
    const candidate = mergeSourceEnrichment(item, verified.get(item.canonicalUrl));
    const key = discoverPostKey(candidate);
    const existing = byPost.get(key);
    byPost.set(
      key,
      !existing
        ? candidate
        : existing.kind === "social_search" && candidate.kind !== "social_search"
          ? mergeSourceEnrichment(candidate, existing)
          : mergeSourceEnrichment(existing, candidate),
    );
  }
  const refreshedPosts = new Set(byPost.keys());
  // Current evidence, including a newly observed zero, supersedes cached metrics.
  for (const item of cachedPosts) {
    const key = discoverPostKey(item);
    if (!byPost.has(key)) byPost.set(key, item);
  }
  const ranked = dedupeSourceItems(
    [...byPost.values()]
      .filter(
        (item) =>
          sourceFreshnessTier(item.publishedAt, now) > 0 &&
          sourceMatchesDiscoverNiche(item, input.nicheKeywords),
      )
      .sort(
        (left, right) =>
          Number(evaluateDiscoverQuality(right, now).eligible) -
            Number(evaluateDiscoverQuality(left, now).eligible) ||
          sourceFreshnessTier(right.publishedAt, now) -
            sourceFreshnessTier(left.publishedAt, now) ||
          sourcePopularity(right, now) - sourcePopularity(left, now),
      ),
  );
  const groups = new Map<string, ContentSourceItem[]>();
  for (const item of ranked) {
    const key = item.platform || item.kind;
    const group = groups.get(key) || [];
    // News is useful supporting context, not a substitute for creator posts.
    if (group.length < (key === "Hacker News" ? 4 : item.platform ? 20 : 8)) group.push(item);
    groups.set(key, group);
  }
  const items: ContentSourceItem[] = [];
  const queues = [...groups]
    .sort(([a], [b]) => Number(a === "Hacker News") - Number(b === "Hacker News"))
    .map(([, values]) => values);
  while (queues.some((queue) => queue.length) && items.length < 96) {
    for (const queue of queues) {
      const item = queue.shift();
      if (item && items.length < 96) items.push(item);
    }
  }
  const warnings = results.flatMap((result) =>
    result.status === "rejected"
      ? [result.reason instanceof Error ? result.reason.message : "A source could not be reached."]
      : [],
  );
  const enriched =
    dependencies.enrichSources && !onProgress
      ? await dependencies.enrichSources(items).catch(() => items)
      : items;
  const relevant = dedupeSourceItems(
    enriched
      .filter(
        (item) =>
          sourceMatchesDiscoverNiche(item, input.nicheKeywords) &&
          sourceFreshnessTier(item.publishedAt, now) > 0,
      )
      .sort(
        (left, right) =>
          sourceFreshnessTier(right.publishedAt, now) -
            sourceFreshnessTier(left.publishedAt, now) ||
          sourcePopularity(right, now) - sourcePopularity(left, now),
      ),
  );
  const final = await dependencies.saveBrief({
    ...input,
    nicheKey,
    items: relevant,
    // A failed adapter is recovered only when its own platform has usable evidence.
    warnings: discoverSourceWarnings(
      warnings,
      relevant.filter((item) => refreshedPosts.has(discoverPostKey(item))),
    ),
  });
  // Let the UI show enriched posts before optional AI inspiration finishes.
  if (onProgress) await onProgress(final);
  return results.length && results.every((result) => result.status === "rejected")
    ? { ...final, allSourcesFailed: true }
    : final;
}

function sourcePopularity(item: ContentSourceItem, now: number) {
  const stats = item.stats || {};
  const engagement =
    (stats.views || 0) +
    (stats.likes || 0) * 4 +
    (stats.comments || 0) * 8 +
    (stats.shares || 0) * 12 +
    (stats.saves || 0) * 12;
  const published = sourcePublicationTime(item.publishedAt, now);
  const days = published === null ? 30 : Math.max(1, (now - published) / 86_400_000);
  // Within a freshness tier, prefer observed momentum over lifetime totals.
  return Math.log1p(engagement / days);
}
