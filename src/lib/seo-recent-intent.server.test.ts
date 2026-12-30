import { describe, expect, it, vi } from "vitest";
import {
  loadRecentSeoIntentCoverage,
  recentSeoIntentCollision,
  seoIntentReference,
  seoReaderIntent,
  type SeoIntentReader,
} from "./seo-recent-intent.server";

const qa = "pre-publish checklist for testing embeds and links before sharing a Bento page";
const choice =
  "choosing and preparing embed blocks (video, social, audio, widgets) for a public profile page";
const published = (question: string) =>
  seoIntentReference({ question }, "published", "/blog/original");
describe("bounded recent reader-intent veto", () => {
  it.each([
    [qa, "pre-publish checklist for testing links and playable embeds on your bento profile"],
    [
      choice,
      "choosing and preparing embed URLs (video, audio, social posts, custom widgets) before adding them to profile pages",
    ],
    [
      "how to prepare source material for a creator content brief",
      "connecting knowledge sources to Bento checklist",
    ],
    [
      "how to review a creator content draft before scheduling",
      "reviewing AI drafts before approving or scheduling",
    ],
    [
      "how to use page analytics to improve a creator call to action",
      "preparing a high-converting page layout using click and traffic data",
    ],
    [
      "how to manage newsletter subscription and paid access separately",
      "paid newsletter access: what unsubscribing does and does not cancel",
    ],
  ])("explains the published collision for %s", (original, paraphrase) => {
    expect(recentSeoIntentCollision({ question: paraphrase }, [published(original)])).toMatchObject(
      { url: "/blog/original", source: "published" },
    );
  });
  it("allows distinct questions using exactly the same evidence family", () => {
    expect(recentSeoIntentCollision({ question: choice }, [published(qa)])).toBeNull();
    expect(
      recentSeoIntentCollision({ question: "how to add an HTTPS widget to your creator page" }, [
        published(qa),
        published(choice),
      ]),
    ).toBeNull();
    expect(
      recentSeoIntentCollision(
        {
          question: "how to choose a newsletter post versus a one-off broadcast",
        },
        [published("how to manage newsletter subscription and paid access separately")],
      ),
    ).toBeNull();
  });
  it("keeps the headline intent when descriptions mention incidental preview checks", () => {
    expect(
      seoReaderIntent({
        question: choice,
        description: "Test all links and embeds on your public page before sharing.",
      }),
    ).toBe("embeds:selection-and-url-preparation");
  });
  it("allows a distinct unknown reader question despite incidental QA in its description", () => {
    expect(
      recentSeoIntentCollision(
        {
          question: "how to prepare coaching availability for a week away",
          title: "A coaching calendar week-off audit",
          description: "Test all links and embeds on your public page before sharing.",
        },
        [published(qa)],
      ),
    ).toBeNull();
  });
  it("does not claim to classify every unknown question", () => {
    expect(
      seoReaderIntent({
        question: "how to prepare coaching availability for a week away",
      }),
    ).toBeNull();
  });
  it("reads bounded recent publications and selected reservations; never article bodies", async () => {
    const calls: unknown[][] = [];
    const client: SeoIntentReader = {
      from(table) {
        const query = {
          select(columns: string) {
            calls.push([table, "select", columns]);
            return query;
          },
          eq(column: string, value: string) {
            calls.push([table, "eq", column, value]);
            return query;
          },
          gte(column: string, value: string) {
            calls.push([table, "gte", column, value]);
            return query;
          },
          order(column: string, options: unknown) {
            calls.push([table, "order", column, options]);
            return query;
          },
          async limit(count: number) {
            calls.push([table, "limit", count]);
            return {
              error: null,
              data:
                table === "seo_articles"
                  ? [{ title: qa, slug: "original", description: "" }]
                  : [
                      {
                        primary_keyword: choice,
                        evidence: {},
                        target_url: "/blog/reserved",
                      },
                    ],
            };
          },
        };
        return query;
      },
    };
    const result = await loadRecentSeoIntentCoverage(Date.parse("2026-12-15T05:00Z"), client);
    expect(result.map((row) => row.source)).toEqual(["published", "reserved"]);
    expect(calls).toContainEqual([
      "seo_articles",
      "gte",
      "published_at",
      "2026-12-01T05:00:00.000Z",
    ]);
    expect(calls).toContainEqual(["seo_topics", "eq", "status", "selected"]);
    expect(calls.filter((row) => row[1] === "limit")).toEqual([
      ["seo_topics", "limit", 64],
      ["seo_articles", "limit", 64],
    ]);
    expect(calls.some((row) => row[1] === "select" && String(row[2]).includes("body"))).toBe(false);
  });
  it("fails closed on an unavailable history read", async () => {
    const query = {
      eq: vi.fn(() => query),
      gte: vi.fn(() => query),
      order: vi.fn(() => query),
      limit: vi.fn(async () => ({
        data: null,
        error: new Error("unavailable"),
      })),
    };
    const client = { from: () => ({ select: () => query }) };
    await expect(loadRecentSeoIntentCoverage(Date.now(), client)).rejects.toThrow(
      "could not be read",
    );
  });
});
it("retains intent coverage when publication commits between the two history reads", async () => {
  const candidate = "how to prepare source material for a creator content brief";
  const publishedTitle = "connecting knowledge sources to Bento checklist";
  let publicationCommitted = false;
  let firstSnapshotSeen = false;
  const client: SeoIntentReader = {
    from(table) {
      const query = {
        select(_columns: string) {
          return query;
        },
        eq(_column: string, _value: string) {
          return query;
        },
        gte(_column: string, _value: string) {
          return query;
        },
        order(_column: string, _options: { ascending: boolean }) {
          return query;
        },
        async limit(_count: number) {
          // The second query observes a commit that occurred after the first
          // snapshot, independent of which query the implementation issues first.
          if (firstSnapshotSeen) await Promise.resolve();
          const isPublished = publicationCommitted;
          if (!firstSnapshotSeen) {
            firstSnapshotSeen = true;
            queueMicrotask(() => {
              publicationCommitted = true;
            });
          }
          return {
            error: null,
            data:
              table === "seo_articles"
                ? isPublished
                  ? [{ title: publishedTitle, slug: "existing-sources", description: "" }]
                  : []
                : isPublished
                  ? []
                  : [
                      {
                        primary_keyword: "Bento knowledge base planning",
                        evidence: { proposedTitle: "Bento knowledge base planning" },
                        target_url: "/blog/existing-sources",
                      },
                    ],
          };
        },
      };
      return query;
    },
  };
  const references = await loadRecentSeoIntentCoverage(Date.now(), client);
  expect(recentSeoIntentCollision({ question: candidate }, references)).toMatchObject({
    source: "published",
    url: "/blog/existing-sources",
  });
});
