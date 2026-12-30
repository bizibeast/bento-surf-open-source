import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, ExternalLink, Lightbulb, TrendingDown } from "lucide-react";
import type { SocialContentInsight } from "@/lib/social-content-insights.server";
import {
  contentSignals,
  publishingRhythm,
  observedPostingDays,
} from "@/lib/social-content-signals";
import { insightNumber } from "@/lib/social-insights-report";
import "./social-content-signals.css";

export function SocialContentSignals({
  content,
  accounts = [],
  now = new Date(),
}: {
  content: SocialContentInsight[];
  accounts?: Array<{ connectionId: string; handle: string }>;
  now?: Date;
}) {
  const signals = contentSignals(content, now);
  return (
    <section className="content-signals" aria-label="What your content is telling you">
      <header className="content-signals-heading">
        <div>
          <p>THE LITTLE THINGS THAT RESONATE</p>
          <h2>What your content is telling you.</h2>
        </div>
        <Link to="/content" search={{ tab: "planner" }}>
          Turn a learning into a plan
          <ArrowRight size={14} />
        </Link>
      </header>
      <div className="content-signals-grid">
        {(["working", "not_working"] as const).map((direction) => {
          const items = signals.filter((signal) => signal.direction === direction).slice(0, 3);
          const Icon = direction === "working" ? Check : TrendingDown;
          return (
            <section key={direction} className={`content-signal-panel ${direction}`}>
              <header>
                <span>
                  <Icon size={16} />
                </span>
                <h3>{direction === "working" ? "What’s working" : "What’s not working"}</h3>
                <small>{items.length}</small>
              </header>
              {items.length ? (
                items.map((signal) => (
                  <article key={signal.id} className="content-signal">
                    <strong>{signal.title}</strong>
                    <p>
                      <b>{insightNumber(signal.median)}</b> median {signal.metric} ·{" "}
                      {Math.round(Math.abs(signal.change) * 100)}%{" "}
                      {direction === "working" ? "above" : "below"} the other posts in this account.
                    </p>
                    <span className="content-signal-sample">
                      {signal.provider === "twitter" ? "X" : signal.provider} · @
                      {accounts.find((account) => account.connectionId === signal.connectionId)
                        ?.handle || signal.provider}{" "}
                      · {signal.count} posts vs {signal.comparisonCount}
                    </span>
                    <p className="content-signal-action">
                      <Lightbulb size={13} />
                      {signal.nextStep}
                    </p>
                    <details>
                      <summary>See the evidence</summary>
                      <p>
                        Comparison median: {insightNumber(signal.baseline)} {signal.metric}. Same
                        account and reporting period; posts under 48 hours old are excluded.
                      </p>
                      {signal.posts.map((post) => (
                        <div className="content-signal-source" key={post.remotePostId}>
                          {post.remotePostUrl && /^https?:\/\//i.test(post.remotePostUrl) ? (
                            <a href={post.remotePostUrl} target="_blank" rel="noreferrer">
                              {post.caption?.slice(0, 85) || "Open post"}
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <span>{post.caption?.slice(0, 85) || "Imported post"}</span>
                          )}
                          <b>{insightNumber(post[signal.metric])}</b>
                        </div>
                      ))}
                    </details>
                  </article>
                ))
              ) : (
                <div className="content-signal-empty">
                  <span>
                    <Lightbulb size={22} />
                  </span>
                  <strong>
                    {direction === "working"
                      ? "Your patterns are still taking shape."
                      : "Nothing clear to flag yet."}
                  </strong>
                  <p>
                    {direction === "working"
                      ? "We need at least three posts with a shared format or opener and three comparison posts from the same account."
                      : "This means there is no supported underperforming pattern in the loaded report, not that every post is performing well."}
                  </p>
                  <small>
                    Posts need 48 hours to settle and comparable metrics. Refresh Insights after
                    more posts are imported.
                  </small>
                </div>
              )}
            </section>
          );
        })}
      </div>
      <p className="content-signals-footnote">
        Observed patterns from imported post metrics, not proof of what caused the result. Post age,
        paid promotion, and missing metrics can affect comparisons.
      </p>
    </section>
  );
}

export function SocialPublishingRhythm({
  content,
  now = new Date(),
}: {
  content: SocialContentInsight[];
  now?: Date;
}) {
  const rhythm = publishingRhythm(content, now);
  return (
    <section className="publishing-rhythm">
      <div>
        <p>SHOWING UP, LITTLE BY LITTLE</p>
        <h3>Posting consistency</h3>
        <span>Last 28 days · UTC · imported posts</span>
      </div>
      <div className="publishing-rhythm-score">
        <strong>
          {rhythm.activeWeeks}
          <small>/ 4</small>
        </strong>
        <span>weeks with a post</span>
      </div>
      <div className="publishing-rhythm-weeks">
        {rhythm.weeks.map((week, i) => (
          <div key={week.from}>
            <span>Week {i + 1}</span>
            <div aria-label={`${week.days} active posting days`}>
              <i style={{ width: `${(week.days / 7) * 100}%` }} />
            </div>
            <small>{week.days} / 7 days</small>
          </div>
        ))}
      </div>
      <Link to="/content" search={{ tab: "planner" }}>
        Find your rhythm
        <ArrowRight size={14} />
      </Link>
    </section>
  );
}

export function SocialPostingDays({
  content,
  accounts,
  now = new Date(),
}: {
  content: SocialContentInsight[];
  accounts: Array<{ connectionId: string; handle: string }>;
  now?: Date;
}) {
  const report = observedPostingDays(content, now);
  const labels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const maximum = Math.max(1, ...(report?.days.map((d) => d.median || 0) || []));
  return (
    <section className="posting-days">
      <div className="content-signals-heading">
        <div>
          <p>A LITTLE TIMING CLUE</p>
          <h2>Best day to post</h2>
        </div>
        <span>{report?.best ? labels[report.best.day] : "Still learning"}</span>
      </div>
      <div className="posting-days-chart">
        {(
          report?.days || [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, count: 0, median: null }))
        ).map((day) => (
          <div key={day.day}>
            <div
              title={`${day.count} posts · ${day.median == null ? "Needs 3 posts" : insightNumber(day.median) + " median " + report?.metric}`}
            >
              <i
                className={report?.best?.day === day.day ? "is-best" : ""}
                style={{
                  height: `${day.median == null ? 5 : Math.max(5, (day.median / maximum) * 100)}%`,
                }}
              />
            </div>
            <span>{labels[day.day]}</span>
          </div>
        ))}
      </div>
      <p>
        {report?.best
          ? `Highest observed median ${report.metric} for @${accounts.find((account) => account.connectionId === report.connectionId)?.handle || report.provider}.`
          : "At least three mature posts on each of two weekdays are needed to identify a lead."}{" "}
        UTC · Same account, selected report period. This is a timing clue, not a prediction.
      </p>
    </section>
  );
}
