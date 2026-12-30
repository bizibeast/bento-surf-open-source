import { describe, expect, it } from "vitest";
import {
  channelsForInterests,
  channelPhoto,
  publisherHandles,
  channelAudience,
  channelVideos,
  companyPosts,
  conversationLinks,
} from "./discover-publisher-sources.server";
import { interestMatch, interestWeights } from "./discover-interest";
import { contentProfileSchema } from "./content-brain";
import { sourceMatchesDiscoverNiche } from "./content-briefs.server";
import { evaluateDiscoverQuality } from "./content-discover-quality";
const now = new Date("2026-12-20T12:00:00Z");
describe("personalized Discover on first load", () => {
  it("matches the subscriber label to the exact YouTube channel and preserves measured views", () => {
    const id = "UC1234567890123456789012";
    const page =
      "var ytInitialData = " +
      JSON.stringify({
        metadata: { channelMetadataRenderer: { externalId: id } },
        header: { accessibilityLabel: "1.04 million subscribers, 900 videos" },
      });
    const xml =
      "<feed><entry><yt:channelId>" +
      id +
      "</yt:channelId><yt:videoId>testid12345</yt:videoId><author><name>Test</name><uri>https://www.youtube.com/channel/" +
      id +
      '</uri></author><published>2026-12-15T00:00:00Z</published><title>Building AI agents</title><media:statistics views="34567"/></entry></feed>';
    const count = channelAudience(page, id);
    expect(count).toBe(1040000);
    expect(channelAudience(page, "other")).toBeNull();
    expect(channelVideos(xml, id, count, now)[0]).toMatchObject({
      platform: "YouTube",
      stats: { views: 34567, followers: 1040000 },
      mediaType: "video",
    });
    expect(channelVideos(xml, id, null, now)).toEqual([]);
    expect(channelVideos(xml.replace("34567", "10"), id, count, now)).toEqual([]);
    expect(channelVideos(xml.replace("2026-12", "2025-12"), id, count, now)).toEqual([]);
  });
  it("requires an exact LinkedIn author and post engagement", () => {
    const root = "https://www.linkedin.com/company/example";
    const post = {
      author: { name: "Example", url: root },
      "@type": "SocialMediaPosting",
      datePublished: "2026-12-18T03:30:00Z",
      url: "https://www.linkedin.com/posts/example_ai-activity-1234567890123456789-test",
      text: "Building AI agents",
      interactionStatistic: {
        interactionType: "https://schema.org/LikeAction",
        userInteractionCount: 234,
      },
    };
    const html =
      '<meta property="og:url" content="' +
      root +
      '"><meta property="og:description" content="Example | 12,345 followers on LinkedIn"><script type="application/ld+json">' +
      JSON.stringify({ "@graph": [post] }) +
      "</script>";
    expect(companyPosts(html, "example", now)[0]?.stats).toEqual({
      likes: 234,
      followers: 12345,
      comments: null,
      shares: null,
    });
    expect(companyPosts(html, "another", now)).toEqual([]);
  });
  it("uses public links only as leads, without borrowing votes or engagement", () => {
    const url = "https://x.com/test/status/1234567890123456789";
    const row = '<a href="' + url + '">300 likes</a>';
    expect(
      conversationLinks(
        row + row + '<a href="https://x.com.example.com/test/status/1234567890123456789">bad</a>',
      ),
    ).toEqual([{ link: url, title: "Public post" }]);
  });
  it("only accepts recent named Threads profile results for the verified handle", () => {
    const post = {
      platform: "Threads",
      threadsProfile: "meta",
      sourceUrl: "https://www.threads.com/@meta/post/abc",
      sourcePublishedAt: "2026-12-18T00:00:00Z",
    };
    expect(evaluateDiscoverQuality(post, now.getTime()).eligible).toBe(true);
    expect(
      evaluateDiscoverQuality({ ...post, threadsProfile: "instagram" }, now.getTime()).eligible,
    ).toBe(false);
    expect(
      evaluateDiscoverQuality({ ...post, sourcePublishedAt: null }, now.getTime()).eligible,
    ).toBe(false);
  });
  it("matches a creator's actual interests without rewarding unrelated distribution news", () => {
    const topics = ["ai building", "distribution"];
    const weights = interestWeights({
      profile: contentProfileSchema.parse({ nicheKeywords: topics }),
      brainItems: [],
      insights: [],
      feedbackSeeds: [{ title: "AI video editing with a coding agent", summary: "" }],
    });
    const good = { title: "Building a Claude Code agent for video editing", summary: "" };
    expect(sourceMatchesDiscoverNiche(good, topics)).toBe(true);
    expect(
      sourceMatchesDiscoverNiche({ title: "Food distribution center opens", summary: "" }, topics),
    ).toBe(false);
    expect(interestMatch(good, weights).score).toBeGreaterThan(
      interestMatch(
        {
          title: "AI tools",
          summary: "Link in my bio",
          platform: "Instagram",
          stats: { likes: 0 },
        },
        weights,
      ).score,
    );
  });
});

it("keeps entertainment references out of creator distribution results", () => {
  const topics = ["ai building", "distribution"];
  expect(
    sourceMatchesDiscoverNiche(
      { title: "Meet the stars and see their favourite Reels", summary: "A holiday interview" },
      topics,
    ),
  ).toBe(false);
  expect(
    sourceMatchesDiscoverNiche(
      { title: "Instagram is rolling out new Reels tools", summary: "" },
      topics,
    ),
  ).toBe(true);
});

it("prioritizes relevant profile links and rotates distinct creators without sending free text", () => {
  const topics = interestWeights({
    profile: contentProfileSchema.parse({ nicheKeywords: ["AI building", "distribution"] }),
    brainItems: [],
    feedbackSeeds: [{ title: "Film", summary: "Seedance VFX workflow" }],
    insights: [],
  });
  for (const network of [0, 1] as const) {
    const links = [
      "https://www.tiktok.com/@filmmaker",
      "https://www.linkedin.com/company/filmmaker/",
      "https://evil.example/@private",
    ];
    const handles = publisherHandles(topics, network, now, links);
    expect(handles[0]).toBe("filmmaker");
    expect(handles).not.toContain("private");
    expect(new Set(handles).size).toBe(network === 0 ? 16 : 10);
    expect(handles).not.toEqual(
      publisherHandles(topics, network, new Date(+now + 86400000), links),
    );
  }
  expect(
    interestMatch({ title: "How I built a Seedance VFX workflow", summary: "" }, topics).score,
  ).toBeGreaterThan(interestMatch({ title: "New AI tools", summary: "" }, topics).score);
});
it("only displays the matching channel photo", () => {
  const html =
    "var ytInitialData = " +
    JSON.stringify({
      metadata: {
        channelMetadataRenderer: {
          externalId: "channel",
          avatar: { thumbnails: [{ url: "https://yt3.ggpht.com/a" }] },
        },
      },
    });
  expect(channelPhoto(html, "other")).toBeNull();
  expect(channelPhoto(html, "channel")).toBe("https://yt3.ggpht.com/a");
});

it("recognizes practical short videos without accepting unrelated tag spam", () => {
  const matches = (title: string) =>
    sourceMatchesDiscoverNiche({ title, summary: "" }, ["ai building"]);
  expect(matches("How to animate your own 3D character #aivideo")).toBe(true);
  expect(matches("My day at the beach #aivideo")).toBe(false);
});

it("keeps self-growth separate from business growth and selects multiple educators per interest", () => {
  const weights = interestWeights({
    profile: contentProfileSchema.parse({
      nicheKeywords: ["ai building", "distribution", "self-growth", "productivity"],
    }),
    brainItems: [],
    feedbackSeeds: [],
    insights: [],
  });
  const chosen = channelsForInterests(weights, now);
  expect(chosen.length).toBeLessThanOrEqual(18);
  expect(new Set(chosen.map((c) => c.id)).size).toBe(chosen.length);
  for (const topic of ["ai", "productivity", "growth"] as const)
    expect(chosen.filter((c) => c.topics.includes(topic)).length).toBeGreaterThanOrEqual(2);
  expect(
    sourceMatchesDiscoverNiche({ title: "7 habits that changed my life", summary: "" }, [
      "self-growth",
    ]),
  ).toBe(true);
  expect(
    sourceMatchesDiscoverNiche({ title: "Quarterly revenue growth", summary: "" }, ["self-growth"]),
  ).toBe(false);
  expect(
    sourceMatchesDiscoverNiche({ title: "A deep work routine", summary: "" }, ["productivity"]),
  ).toBe(true);
});
