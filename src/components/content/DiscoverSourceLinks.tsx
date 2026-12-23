import { ArrowUpRight } from "lucide-react";
import type { Subject } from "@/lib/discover-interest";
type Reference = [Subject, string, string, string];
const sources: Record<string, Reference[]> = {
  Facebook: [
    ["coding", "GitHub", "Developer projects and open source", "https://www.facebook.com/GitHub/"],
    ["automation", "Zapier", "Automation ideas", "https://www.facebook.com/Zapier/"],
    ["startups", "Y Combinator", "Founder stories", "https://www.facebook.com/YCombinator/"],
    ["ai", "OpenAI", "Model releases and demonstrations", "https://www.facebook.com/OpenAI/"],
    [
      "video",
      "Adobe Video",
      "Editing and production techniques",
      "https://www.facebook.com/adobevideo/",
    ],
    [
      "distribution",
      "Instagram",
      "Creative formats and platform news",
      "https://www.facebook.com/instagram/",
    ],
  ],
  Threads: [
    [
      "distribution",
      "@instagram",
      "Creator tools and new formats",
      "https://www.threads.com/@instagram",
    ],
    ["ai", "@meta", "Meta AI and product updates", "https://www.threads.com/@meta"],
    [
      "distribution",
      "@threads",
      "Publishing and conversations",
      "https://www.threads.com/@threads",
    ],
  ],
  YouTube: [
    [
      "video",
      "Theoretically Media",
      "AI filmmaking breakdowns",
      "https://www.youtube.com/@TheoreticallyMedia/videos",
    ],
    ["ai", "Matt Wolfe", "AI tools and launches", "https://www.youtube.com/@mreflow/videos"],
    [
      "coding",
      "Fireship",
      "Development in short explainers",
      "https://www.youtube.com/@Fireship/videos",
    ],
    ["distribution", "vidIQ", "Growing an audience", "https://www.youtube.com/@vidIQ/videos"],
  ],
  TikTok: [
    ["ai", "#aitools", "Short tool demonstrations", "https://www.tiktok.com/tag/aitools"],
    [
      "video",
      "#aivideo",
      "Video effects and creative formats",
      "https://www.tiktok.com/tag/aivideo",
    ],
    ["automation", "#automation", "Workflow walkthroughs", "https://www.tiktok.com/tag/automation"],
    [
      "distribution",
      "#contentstrategy",
      "Hooks and creator strategy",
      "https://www.tiktok.com/tag/contentstrategy",
    ],
  ],
  X: [
    ["ai", "@OpenAI", "Product launches", "https://x.com/OpenAI"],
    ["coding", "@AnthropicAI", "Developer releases", "https://x.com/AnthropicAI"],
    ["startups", "@levelsio", "Independent product building", "https://x.com/levelsio"],
    ["automation", "@n8n_io", "Workflow ideas", "https://x.com/n8n_io"],
  ],
  Instagram: [
    ["video", "#aivideo", "AI filmmaking", "https://www.instagram.com/explore/tags/aivideo/"],
    ["ai", "#aitools", "Tool demonstrations", "https://www.instagram.com/explore/tags/aitools/"],
  ],
  LinkedIn: [
    ["ai", "OpenAI", "Research and launches", "https://www.linkedin.com/company/openai/posts/"],
    [
      "coding",
      "Anthropic",
      "Developer tools",
      "https://www.linkedin.com/company/anthropicresearch/posts/",
    ],
  ],
};
export function DiscoverSourceLinks({
  platform,
  interests,
  loading,
}: {
  platform: string;
  interests: Subject[];
  loading: boolean;
}) {
  const links = (
    platform === "Facebook" && !interests.length
      ? (["video", "ai", "distribution"] as Subject[])
      : interests
  )
    .flatMap((t) => (sources[platform] || []).filter(([subject]) => subject === t))
    .slice(0, 3);
  if (platform === "Facebook" && links.length)
    return (
      <section aria-label="Facebook Page timelines" className="my-5">
        <h3 className="font-semibold">Facebook Pages for your interests</h3>
        <p className="mt-1 mb-4 text-sm text-muted-foreground">
          Timelines are shown by Facebook. Page search and ranked Facebook posts require additional
          access.
        </p>
        <div
          className="grid gap-4"
          style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,320px),1fr))" }}
        >
          {links.map(([, name, description, url]) => (
            <div key={url} className="min-w-0 overflow-hidden rounded-2xl border bg-card">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 p-4 text-sm"
              >
                <span>
                  <strong>{name}</strong>
                  <span className="block text-muted-foreground">{description}</span>
                </span>
                <ArrowUpRight size={16} />
              </a>
              {
                <iframe
                  title={name + " Facebook timeline"}
                  className="mx-auto block w-full max-w-[340px] border-0"
                  height="540"
                  loading="lazy"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  src={
                    "https://www.facebook.com/plugins/page.php?href=" +
                    encodeURIComponent(url) +
                    "&tabs=timeline&width=340&height=540&small_header=true&adapt_container_width=true&hide_cover=false&show_facepile=false"
                  }
                />
              }
            </div>
          ))}
        </div>
      </section>
    );
  return (
    <section aria-label={platform + " source suggestions"} className="my-4">
      <p role="status" className="text-sm text-muted-foreground">
        {loading
          ? "Checking " + platform + " for recent posts…"
          : platform === "Facebook"
            ? "Public Page search is unavailable until Meta grants access."
            : platform === "Threads"
              ? "Before approval, profile discovery is limited to selected Meta accounts."
              : "No recent " + platform + " posts could be verified for your topics."}
      </p>

      {links.length > 0 && (
        <>
          <h3 className="mt-4 text-base font-semibold">Explore your interests on {platform}</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {links.map(([, name, description, url]) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-2xl border bg-card p-4 text-sm hover:border-current"
              >
                <strong className="flex items-center justify-between">
                  {name}
                  <ArrowUpRight size={16} />
                </strong>
                <span className="mt-1 block text-muted-foreground">{description}</span>
              </a>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

// TikTok's own profile cards are separate from posts whose metrics Bento can verify.
const educators: Record<Subject, string[]> = {
  growth: ["melrobbins", "jayshetty"],
  productivity: ["aliabdaal", "jeffsu"],
  ai: ["rileybrown.ai", "matty_mctech", "mkbhd"],
  coding: ["thecodercoder", "github"],
  video: ["jordi.koalitic", "zachking", "capcut"],
  distribution: ["vidiq", "hootsuite"],
  automation: ["zapier", "matty_mctech"],
  startups: ["ycombinator", "shopify"],
};
export function TikTokCreators({
  interests,
  shown,
  restricted = false,
}: {
  interests: Subject[];
  shown: string[];
  restricted?: boolean;
}) {
  const handles = [
    ...new Set([0, 1, 2].flatMap((i) => interests.map((t) => educators[t]?.[i]).filter(Boolean))),
  ]
    .filter((h) => !shown.includes(h))
    .slice(0, 3);
  if (!handles.length) return null;
  return (
    <section aria-label="More TikTok creators" className="my-6">
      <h3 className="mb-3 text-base font-semibold">More TikTok creators for your interests</h3>
      <div
        className="grid gap-4"
        style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,320px),1fr))" }}
      >
        {handles.map((h) => (
          <div key={h} className="min-w-0 overflow-hidden rounded-2xl border bg-card">
            {restricted ? (
              <strong className="block p-4 text-sm">@{h}</strong>
            ) : (
              <>
                <a
                  href={"https://www.tiktok.com/@" + h}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-4 text-sm font-semibold"
                >
                  @{h}
                  <ArrowUpRight size={16} />
                </a>
                <iframe
                  title={"TikTok videos by @" + h}
                  src={"https://www.tiktok.com/embed/@" + h}
                  height="460"
                  loading="lazy"
                  className="block w-full border-0"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              </>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
