/** A conservative veto for known repeated reader outcomes, not a general semantic oracle. */
export const SEO_RECENT_INTENT_DAYS = 14;
export const SEO_RECENT_INTENT_LIMIT = 64;
export type SeoReaderQuestion = {
  question: string;
  title?: string;
  description?: string;
};
export type SeoIntentReference = {
  question: string;
  intentKey: string | null;
  url: string | null;
  source: "published" | "reserved" | "queued";
};

function keyFor(text: string): string | null {
  const value = text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^a-z0-9]+/g, " ");
  const has = (pattern: RegExp) => pattern.test(value);
  if (
    has(/\b(test|testing|check|checking|verify|verifying)\b/) &&
    has(/\b(links?|embeds?|playable)\b/) &&
    has(/\b(page|pages|profile|profiles)\b/) &&
    has(/\b(publish|publishing|share|sharing)\b/)
  )
    return "public-page:pre-share-testing";
  if (
    has(/\b(embeds?|widgets?|video|audio|social)\b/) &&
    has(/\b(choose|choosing|select|selecting|pick|picking|match|matching|prepare|preparing)\b/) &&
    has(/\b(blocks?|urls?|page|pages|profile|profiles)\b/)
  )
    return "embeds:selection-and-url-preparation";
  if (
    has(/\b(sources?|knowledge|brain)\b/) &&
    has(/\b(connect|connecting|gather|gathering|prepare|preparing|sync|syncing)\b/)
  )
    return "content:source-preparation";
  if (
    has(/\b(drafts?)\b/) &&
    has(/\b(review|reviewing|check|checking|approve|approving)\b/) &&
    has(/\b(schedule|scheduling|approve|approving|approval)\b/)
  )
    return "content:draft-review-before-scheduling";
  if (
    has(/\b(analytics|clicks?|traffic)\b/) &&
    has(/\b(improve|improving|layout|converting|optimize|optimizing|rewrite|rewriting)\b/) &&
    has(/\b(page|pages|layout|cta)\b|call to action/)
  )
    return "public-page:analytics-led-changes";
  if (
    has(/\b(newsletter|subscription|subscriptions)\b/) &&
    has(/\b(paid|billing|access)\b/) &&
    (has(/\b(unsubscrib\w*|cancel\w*)\b/) ||
      (has(/\b(subscription|subscriptions)\b/) && has(/\b(separate|separately)\b/)))
  )
    return "newsletter:email-subscription-versus-paid-access";
  return null;
}

export function seoReaderIntent(question: SeoReaderQuestion): string | null {
  // Classify the reader question/headline, never incidental tasks in a description.
  for (const text of [question.question, question.title]) {
    if (!text) continue;
    const key = keyFor(text.slice(0, 1000));
    if (key) return key;
  }
  return null;
}

export function seoIntentReference(
  question: SeoReaderQuestion,
  source: SeoIntentReference["source"],
  url: string | null,
): SeoIntentReference {
  return {
    question: question.question.slice(0, 500),
    intentKey: seoReaderIntent(question),
    source,
    url,
  };
}

export function recentSeoIntentCollision(
  question: SeoReaderQuestion,
  references: readonly SeoIntentReference[],
): SeoIntentReference | null {
  const key = seoReaderIntent(question);
  return key ? (references.find((reference) => reference.intentKey === key) ?? null) : null;
}

export function seoIntentVetoReason(reference: SeoIntentReference): string {
  return `Recent ${reference.source} reader intent already covered: ${reference.url ?? reference.question.slice(0, 180)} (${reference.intentKey}).`;
}

type Result = { data: unknown[] | null; error: unknown };
type Query = {
  eq(column: string, value: string): Query;
  gte(column: string, value: string): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): PromiseLike<Result>;
};
export type SeoIntentReader = {
  from(table: "seo_articles" | "seo_topics"): {
    select(columns: string): Query;
  };
};
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function text(value: unknown, limit = 500): string {
  return typeof value === "string" ? value.slice(0, limit).trim() : "";
}
function blogUrl(value: unknown): string | null {
  const slug = text(value).replace(/^\/blog\//, "");
  return /^[a-z0-9-]{1,180}$/.test(slug) ? `/blog/${slug}` : null;
}

export async function loadRecentSeoIntentCoverage(
  now = Date.now(),
  client?: SeoIntentReader,
): Promise<SeoIntentReference[]> {
  const db = client ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const since = new Date(now - SEO_RECENT_INTENT_DAYS * 86_400_000).toISOString();
  // Publication atomically moves a topic out of selected and its article into
  // published. Read reservations first so that transition cannot hide both rows.
  const reservedResult = await db
    .from("seo_topics")
    .select("primary_keyword,evidence,target_url,updated_at")
    .eq("status", "selected")
    .gte("updated_at", since)
    .order("updated_at", { ascending: false })
    .limit(SEO_RECENT_INTENT_LIMIT);
  const results = [
    await db
      .from("seo_articles")
      .select("slug,title,description,published_at")
      .eq("status", "published")
      .gte("published_at", since)
      .order("published_at", { ascending: false })
      .limit(SEO_RECENT_INTENT_LIMIT),
    reservedResult,
  ];
  if (results.some((result) => result.error || !Array.isArray(result.data))) {
    throw new Error("Recent SEO reader-intent coverage could not be read.");
  }
  const published = results[0]!.data!.slice(0, SEO_RECENT_INTENT_LIMIT).map((row) => {
    const article = object(row);
    const title = text(article.title);
    if (!title) throw new Error("Recent SEO article intent is unavailable.");
    return seoIntentReference(
      { question: title, description: text(article.description, 1000) },
      "published",
      blogUrl(article.slug),
    );
  });
  const reserved = results[1]!.data!.slice(0, SEO_RECENT_INTENT_LIMIT).map((row) => {
    const topic = object(row);
    const evidence = object(topic.evidence);
    const keyword = text(topic.primary_keyword);
    if (!keyword) throw new Error("Reserved SEO reader intent is unavailable.");
    return seoIntentReference(
      {
        question: keyword,
        title: text(evidence.proposedTitle),
        description: text(evidence.searcherProblem, 1000),
      },
      "reserved",
      blogUrl(topic.target_url),
    );
  });
  return [...published, ...reserved];
}
