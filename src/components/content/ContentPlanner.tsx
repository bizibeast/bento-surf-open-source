import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Columns3,
  Film,
  Lightbulb,
  List,
  Plus,
  Search,
} from "lucide-react";
import { getSocialScheduler } from "@/lib/social-scheduler.functions";
import { toast } from "sonner";
import { creativeClaudePrompt } from "@/lib/creative-handoff";
import {
  getCreativeWorkspace,
  getCreativePlanner,
  saveCreativeIdea,
} from "@/lib/creative-studio.functions";
import type { SchedulerPost } from "@/lib/social-scheduler";
import type { BrainItem } from "@/lib/content-brain";
import { plannerDetails, plannerDay, plannerSummary, PLANNER_STAGES } from "@/lib/content-planner";
import { PlannerIdeaEditor, type PlannerIdeaInput } from "./PlannerIdeaEditor";
import "./content-studio.css";

export function ContentPlanner({
  assistantName = "Benny",
  items = [],
  loadingIdeas,
  ideasError,
  onRetryIdeas,
  onSaveIdea,
  onAskAgent,
}: {
  assistantName?: string;
  items?: BrainItem[];
  loadingIdeas: boolean;
  ideasError?: string;
  onRetryIdeas: () => void;
  onSaveIdea: (item: PlannerIdeaInput) => Promise<void>;
  onAskAgent: (prompt: string) => void;
}) {
  const scheduler = useQuery({
    queryKey: ["social-scheduler"],
    queryFn: () => getSocialScheduler(),
    staleTime: 30_000,
  });
  const [view, setView] = useState<"board" | "month" | "list">("month");
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState(() => new Date());
  const [editor, setEditor] = useState<{ idea?: BrainItem; plannedDate?: string } | null>(null);
  const ideas = items.filter((item) => item.kind === "inspiration" && item.status === "confirmed");
  const posts: SchedulerPost[] = scheduler.data?.posts || [];
  const timezone = scheduler.data?.postingSchedule.timezone || "UTC";
  const summary = plannerSummary(ideas, posts, new Date(), timezone);
  const matches = (text: string) => text.toLowerCase().includes(search.trim().toLowerCase());
  const visibleIdeas = ideas.filter((idea) =>
    matches(idea.title + " " + idea.content + " " + plannerDetails(idea).hook),
  );
  const visiblePosts = posts.filter((post) => matches((post.title || "") + " " + post.body));
  const dateLabel = (value: string) =>
    new Date(value.length === 10 ? value + "T12:00:00Z" : value).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      timeZone: value.length === 10 ? "UTC" : timezone,
    });
  const stats = [
    {
      label: "In the pipeline",
      count: summary.active.length,
      icon: Lightbulb,
      tint: "sky",
      note: "Ideas taking shape",
      loading: loadingIdeas,
      error: ideasError,
    },
    {
      label: "Due this week",
      count: summary.due.length,
      icon: CalendarDays,
      tint: "lavender",
      note: `${dateLabel(summary.today)} – ${dateLabel(summary.until)}`,
      loading: loadingIdeas,
      error: ideasError,
    },
    {
      label: "Ready to film",
      count: summary.ready.length,
      icon: Film,
      tint: "amber",
      note: "Your next recording session",
      loading: loadingIdeas,
      error: ideasError,
    },
    {
      label: "Posted",
      count: summary.published.length,
      icon: Check,
      tint: "mint",
      note: "Published through Scheduler",
      loading: scheduler.isPending,
      error: scheduler.isError,
    },
  ];
  const postDate = (post: SchedulerPost) =>
    post.scheduledAt || post.targets.find((target) => target.publishedAt)?.publishedAt;
  const postName = (post: SchedulerPost) =>
    post.title || post.body.slice(0, 110) || "Untitled draft";
  const ideaCard = (idea: BrainItem) => {
    const plan = plannerDetails(idea);
    return (
      <article key={idea.id} className="planner-post">
        <div className="planner-card-top">
          <span>{plan.format === "unspecified" ? "Idea" : plan.format}</span>
          <span className={`planner-priority is-${plan.priority}`}>{plan.priority}</span>
        </div>
        <button className="planner-idea-title" onClick={() => setEditor({ idea })}>
          <h3>{idea.title}</h3>
        </button>
        {plan.hook ? <blockquote>{plan.hook}</blockquote> : <p>{idea.content.slice(0, 150)}</p>}
        <div className="planner-card-bottom">
          <span>
            {plan.platforms.map((p) => (p === "twitter" ? "X" : p)).join(" · ") ||
              "Choose platform"}
          </span>
          <span
            className={
              plan.plannedDate && plan.plannedDate < summary.today && plan.stage !== "done"
                ? "planner-overdue"
                : ""
            }
          >
            <Clock3 size={11} />
            {plan.plannedDate ? dateLabel(plan.plannedDate) : "No date yet"}
          </span>
        </div>
        <button className="studio-text-button" onClick={() => setEditor({ idea })}>
          Research & develop <ArrowRight size={13} />
        </button>
      </article>
    );
  };
  const postCard = (post: SchedulerPost) => (
    <Link key={post.id} to="/post-scheduler" search={{ postId: post.id }} className="planner-post">
      <div className="planner-card-top">
        <span>
          {post.targets
            .map((t) => (t.provider === "twitter" ? "X" : t.provider))
            .filter((v, i, a) => a.indexOf(v) === i)
            .join(" · ") || "Draft"}
        </span>
        <ArrowUpRight size={14} />
      </div>
      {post.media[0]?.mimeType.startsWith("image/") && (
        <img src={post.media[0].url} alt="" loading="lazy" />
      )}
      <h3>{postName(post)}</h3>
      <div className="planner-card-bottom">
        <span>{post.status.replaceAll("_", " ")}</span>
        <span>{post.scheduledAt ? dateLabel(post.scheduledAt) : "Unscheduled"}</span>
      </div>
    </Link>
  );
  const monthStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const gridStart = new Date(
    cursor.getFullYear(),
    cursor.getMonth(),
    1 - ((monthStart.getDay() + 6) % 7),
  );
  const days = Array.from(
    { length: 42 },
    (_, i) => new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i),
  );
  const dateKey = (day: Date) =>
    `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  const undated = visibleIdeas.filter(
    (idea) => !plannerDetails(idea).plannedDate && plannerDetails(idea).stage !== "done",
  );
  const weekStart = new Date(summary.today + "T12:00:00Z");
  weekStart.setUTCDate(weekStart.getUTCDate() - 6);
  const weekStartKey = weekStart.toISOString().slice(0, 10);
  const checks = [
    {
      title: "Catch a fresh idea",
      done: ideas.some((idea) => plannerDay(idea.createdAt, timezone) >= weekStartKey),
      note: "Give your next story a place to start.",
      action: () => setEditor({}),
    },
    {
      title: "Give this week a little shape",
      done: summary.due.length > 0,
      note: "Add a planned date to an idea.",
      action: () => setEditor({ idea: summary.active[0], plannedDate: summary.today }),
    },
    {
      title: "Choose your formats and platforms",
      done:
        summary.active.length > 0 &&
        !summary.active.some((idea) => {
          const p = plannerDetails(idea);
          return p.format === "unspecified" || !p.platforms.length;
        }),
      note: "Help each idea find the right home.",
      action: () => setEditor({ idea: summary.issues[0]?.idea || summary.active[0] }),
    },
    {
      title: "Review what’s ready",
      done: ideas.some(
        (idea) =>
          plannerDetails(idea).stage === "done" &&
          plannerDay(idea.updatedAt, timezone) >= weekStartKey,
      ),
      note: "Review your finished work before publishing.",
      action: () => {
        setView("board");
        document.getElementById("planner-views")?.scrollIntoView({ behavior: "smooth" });
      },
    },
  ];
  return (
    <section className="studio-workspace planner-workspace" aria-labelledby="planner-title">
      <header className="studio-heading">
        <div>
          <p className="studio-eyebrow">
            <span />
            Your content calendar
          </p>
          <h1 id="planner-title">
            A little plan.
            <br />
            <em>A lot of possibility.</em>
          </h1>
          <p>Collect the idea, make the thing, find its day. Your whole creative week, together.</p>
        </div>
        <button className="studio-button" onClick={() => setEditor({})}>
          <Plus size={16} />
          Capture an idea
        </button>
      </header>
      <div className="studio-stats">
        {stats.map((stat) => (
          <div key={stat.label} className={`studio-stat studio-tint-${stat.tint}`}>
            <div>
              <span>{stat.label}</span>
              <stat.icon size={18} />
            </div>
            <strong>{stat.loading || stat.error ? "..." : stat.count}</strong>
            <p>{stat.note}</p>
          </div>
        ))}
      </div>
      {ideasError && (
        <div role="alert" className="studio-notice">
          {ideasError}
          <button onClick={onRetryIdeas}>Retry ideas</button>
        </div>
      )}
      {scheduler.isError && (
        <div role="alert" className="studio-notice">
          Your posts could not load.
          <button onClick={() => void scheduler.refetch()}>Try again</button>
        </div>
      )}
      {scheduler.data?.locked && (
        <div className="studio-notice">
          Connect publishing tools with a Creator plan.
          <Link to="/settings">
            View your plan <ArrowRight size={14} />
          </Link>
        </div>
      )}
      <div className="planner-toolbar" id="planner-views">
        <div className="studio-segmented" aria-label="Planner view">
          {(
            [
              { id: "month", title: "Month", icon: CalendarDays },
              { id: "board", title: "Pipeline", icon: Columns3 },
              { id: "list", title: "List", icon: List },
            ] as const
          ).map((item) => (
            <button key={item.id} aria-pressed={view === item.id} onClick={() => setView(item.id)}>
              <item.icon size={14} />
              {item.title}
            </button>
          ))}
        </div>
        <label className="planner-search">
          <Search size={15} />
          <input
            type="search"
            aria-label="Search content planner"
            placeholder="Find an idea or post…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button
          className="studio-text-button"
          onClick={() =>
            onAskAgent(
              "Read get_creative_planner, my saved styles and current Scheduler drafts. Help plan next week. Update idea stages, planned dates and research with save_creative_idea using each current updatedAt. Planned dates are planning only; do not schedule or publish.",
            )
          }
        >
          <Bot size={15} />
          Plan with {assistantName}
          <ArrowUpRight size={14} />
        </button>
      </div>
      {view === "board" ? (
        <div
          className="planner-pipeline-scroll"
          tabIndex={0}
          aria-label="Production pipeline, scroll to see all stages"
        >
          <div className="planner-production-board">
            {Object.entries(PLANNER_STAGES).map(([stage, label], index) => {
              const laneIdeas = visibleIdeas.filter((idea) => plannerDetails(idea).stage === stage);
              return (
                <section
                  key={stage}
                  className={`planner-lane planner-lane-${["sky", "lavender", "amber", "mint"][index % 4]}`}
                >
                  <header>
                    <h2>{label}</h2>
                    <span>{loadingIdeas ? "…" : laneIdeas.length}</span>
                  </header>
                  {laneIdeas.map(ideaCard)}
                  {!laneIdeas.length && (
                    <p className="planner-empty">
                      {loadingIdeas
                        ? "Loading ideas…"
                        : ideasError
                          ? "Ideas unavailable."
                          : search
                            ? "No matching ideas."
                            : stage === "idea"
                              ? "Every good story starts somewhere."
                              : "A little room for what’s next."}
                    </p>
                  )}
                  {stage === "idea" && (
                    <button className="planner-add" onClick={() => setEditor({})}>
                      <Plus size={14} />
                      Add an idea
                    </button>
                  )}
                </section>
              );
            })}
            {[
              { label: "Scheduler drafts", status: ["draft"] },
              { label: "Scheduled", status: ["scheduled", "publishing"] },
              { label: "Posted", status: ["published"] },
            ].map((lane) => (
              <section key={lane.label} className="planner-lane planner-lane-mint">
                <header>
                  <h2>{lane.label}</h2>
                  <span>{visiblePosts.filter((p) => lane.status.includes(p.status)).length}</span>
                </header>
                {visiblePosts.filter((p) => lane.status.includes(p.status)).map(postCard)}
                <Link to="/post-scheduler" className="planner-add">
                  Open Scheduler
                  <ArrowUpRight size={13} />
                </Link>
              </section>
            ))}
          </div>
        </div>
      ) : view === "month" ? (
        <section className="planner-calendar-panel">
          <div className="studio-panel-heading">
            <div>
              <h2>{cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
              <p>Planned ideas & scheduled posts · {timezone}</p>
            </div>
            <div className="planner-month-actions">
              <button
                aria-label="Previous month"
                onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
              >
                <ChevronLeft size={16} />
              </button>
              <button onClick={() => setCursor(new Date())}>Today</button>
              <button
                aria-label="Next month"
                onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
          <div className="planner-calendar-scroll">
            <div className="planner-calendar">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
                <div key={day} className="planner-day-label">
                  {day}
                </div>
              ))}
              {days.map((day) => {
                const key = dateKey(day);
                return (
                  <div
                    key={key}
                    className={`planner-day ${day.getMonth() !== cursor.getMonth() ? "is-outside" : ""} ${key === summary.today ? "is-today" : ""}`}
                  >
                    <button
                      className="planner-day-number"
                      aria-label={`Add idea for ${key}`}
                      onClick={() => setEditor({ plannedDate: key })}
                    >
                      {day.getDate()}
                      <Plus size={10} />
                    </button>
                    {visibleIdeas
                      .filter((idea) => plannerDetails(idea).plannedDate === key)
                      .map((idea) => (
                        <button
                          key={idea.id}
                          className={`planner-calendar-post is-idea stage-${plannerDetails(idea).stage}`}
                          onClick={() => setEditor({ idea })}
                          title={`${PLANNER_STAGES[plannerDetails(idea).stage]} · ${idea.title}`}
                        >
                          {idea.title}
                        </button>
                      ))}
                    {visiblePosts
                      .filter(
                        (post) => postDate(post) && plannerDay(postDate(post)!, timezone) === key,
                      )
                      .map((post) => (
                        <Link
                          key={post.id}
                          to="/post-scheduler"
                          search={{ postId: post.id }}
                          className={`planner-calendar-post ${post.status === "published" ? "is-published" : ""}`}
                          title={`${post.status} · ${postName(post)}`}
                        >
                          {postName(post)}
                        </Link>
                      ))}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="planner-legend">
            <span>
              <i className="studio-tint-lavender" />
              Planned idea
            </span>
            <span>
              <i className="studio-tint-amber" />
              Scheduled post
            </span>
            <span>
              <i className="studio-tint-mint" />
              Published
            </span>
            <small>Click a day to add an idea. Planning never publishes.</small>
          </div>
          {undated.length > 0 && (
            <div className="planner-undated">
              <strong>
                Waiting for a day <span>{undated.length}</span>
              </strong>
              <div>
                {undated.map((idea) => (
                  <button key={idea.id} onClick={() => setEditor({ idea })}>
                    {idea.title}
                    <Plus size={12} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="planner-calendar-panel">
          <div className="studio-panel-heading">
            <div>
              <h2>Your content, at a glance</h2>
              <p>Planned dates first. Undated ideas have a home here too.</p>
            </div>
            <span>{visibleIdeas.length + visiblePosts.length} items</span>
          </div>
          <div className="planner-list-scroll">
            <table className="planner-list">
              <thead>
                <tr>
                  <th>Content</th>
                  <th>Stage</th>
                  <th>Format</th>
                  <th>Platforms</th>
                  <th>Date</th>
                  <th>Priority</th>
                </tr>
              </thead>
              <tbody>
                {[...visibleIdeas]
                  .sort((a, b) =>
                    (plannerDetails(a).plannedDate || "9999").localeCompare(
                      plannerDetails(b).plannedDate || "9999",
                    ),
                  )
                  .map((idea) => {
                    const plan = plannerDetails(idea);
                    return (
                      <tr key={idea.id}>
                        <td>
                          <button onClick={() => setEditor({ idea })}>{idea.title}</button>
                        </td>
                        <td>{PLANNER_STAGES[plan.stage]}</td>
                        <td>{plan.format === "unspecified" ? "Choose format" : plan.format}</td>
                        <td>{plan.platforms.join(", ") || "Choose platform"}</td>
                        <td>{plan.plannedDate ? dateLabel(plan.plannedDate) : "No date"}</td>
                        <td>
                          <span className={`planner-priority is-${plan.priority}`}>
                            {plan.priority}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                {visiblePosts.map((post) => (
                  <tr key={post.id}>
                    <td>
                      <Link to="/post-scheduler" search={{ postId: post.id }}>
                        {postName(post)}
                      </Link>
                    </td>
                    <td>{post.status.replaceAll("_", " ")}</td>
                    <td>
                      {post.media.some((m) => m.mimeType.startsWith("video/"))
                        ? "video"
                        : post.media.length > 1
                          ? "carousel"
                          : "post"}
                    </td>
                    <td>
                      {post.targets
                        .map((t) => t.provider)
                        .filter((v, i, a) => a.indexOf(v) === i)
                        .join(", ")}
                    </td>
                    <td>{post.scheduledAt ? dateLabel(post.scheduledAt) : "No date"}</td>
                    <td>Scheduler</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!visibleIdeas.length && !visiblePosts.length && (
            <p className="planner-empty">
              {search
                ? "No matching content."
                : loadingIdeas || scheduler.isPending
                  ? "Loading your content…"
                  : "Capture an idea to start your plan."}
            </p>
          )}
        </section>
      )}
      <div className="planner-bottom-grid">
        <section className="studio-working-panel">
          <div className="studio-panel-heading">
            <h2>Needs attention</h2>
            <span>{summary.issues.length + summary.failed.length}</span>
          </div>
          {summary.issues.slice(0, 6).map(({ idea, reasons }) => (
            <button
              className="planner-attention-item"
              key={idea.id}
              onClick={() => setEditor({ idea })}
            >
              <span>
                <strong>{idea.title}</strong>
                <small>{reasons.join(" · ")}</small>
              </span>
              <ArrowUpRight size={15} />
            </button>
          ))}
          {summary.issues.length > 6 && (
            <p className="studio-help">
              {summary.issues.length - 6} more ideas need a look in Pipeline or List.
            </p>
          )}
          {summary.failed.map((post) => (
            <Link
              key={post.id}
              className="planner-attention-item"
              to="/post-scheduler"
              search={{ postId: post.id }}
            >
              <span>
                <strong>{postName(post)}</strong>
                <small>
                  {post.status === "failed"
                    ? "Publishing failed"
                    : "Some destinations need another look"}
                </small>
              </span>
              <ArrowUpRight size={15} />
            </Link>
          ))}
          {!summary.issues.length && !summary.failed.length && (
            <div className="planner-all-clear">
              <Check size={20} />
              <div>
                <strong>
                  {loadingIdeas || ideasError || scheduler.isPending || scheduler.isError
                    ? "Waiting for your content"
                    : "A little peace of mind."}
                </strong>
                <p>
                  {loadingIdeas || ideasError || scheduler.isPending || scheduler.isError
                    ? "We’ll check once everything loads."
                    : "Your loaded ideas and posts have no outstanding checks."}
                </p>
              </div>
            </div>
          )}
        </section>
        <section className="studio-working-panel">
          <div className="studio-panel-heading">
            <h2>Content mix</h2>
            <span>By pillar</span>
          </div>
          <p className="studio-help">A little variety keeps your feed feeling like you.</p>
          {summary.mix
            .filter((item) => item.count)
            .map((item, i) => (
              <div key={item.pillar} className="planner-mix-row">
                <span>{item.pillar === "unspecified" ? "Needs a pillar" : item.pillar}</span>
                <div>
                  <i
                    className={`studio-tint-${["sky", "lavender", "amber", "mint"][i % 4]}`}
                    style={{ width: `${(item.count / Math.max(1, summary.active.length)) * 100}%` }}
                  />
                </div>
                <strong>{item.count}</strong>
              </div>
            ))}
          {!summary.active.length && (
            <p className="planner-empty">
              Choose a content pillar when you save an idea. Your mix will grow here.
            </p>
          )}
          <p className="studio-help">
            {loadingIdeas || ideasError
              ? "Waiting for saved ideas."
              : `${summary.active.length} active saved ideas. Completed ideas and Scheduler posts are excluded.`}
          </p>
        </section>
      </div>
      <section className="studio-working-panel planner-weekly">
        <div className="studio-panel-heading">
          <div>
            <h2>Your weekly little wins</h2>
            <p>A checklist that updates as your plan takes shape.</p>
          </div>
          <span>
            {loadingIdeas || ideasError ? "..." : checks.filter((task) => task.done).length} /{" "}
            {checks.length} ready
          </span>
        </div>
        <div className="planner-checklist">
          {checks.map((task) => (
            <button
              key={task.title}
              onClick={task.action}
              disabled={loadingIdeas || Boolean(ideasError)}
            >
              <span className={`planner-check ${task.done ? "is-complete" : ""}`}>
                {task.done && <Check size={13} />}
              </span>
              <span>
                <strong>{task.title}</strong>
                <small>{task.note}</small>
              </span>
              <ArrowRight size={13} />
            </button>
          ))}
        </div>
      </section>
      <p className="studio-help">
        Your latest 200 saved ideas and 100 Scheduler posts. Planned dates organize your work; use
        Scheduler to publish. Items marked Done are not counted as published posts.
      </p>
      {editor && (
        <PlannerIdeaEditor
          idea={editor.idea}
          plannedDate={editor.plannedDate}
          onClose={() => setEditor(null)}
          onSave={onSaveIdea}
          onAskAgent={onAskAgent}
          assistantName={assistantName}
        />
      )}
    </section>
  );
}

export function CreativePlannerWorkspace({ onAskAgent }: { onAskAgent: (prompt: string) => void }) {
  const client = useQueryClient();
  const workspace = useQuery({
    queryKey: ["creative-workspace"],
    queryFn: () => getCreativeWorkspace(),
    staleTime: 15000,
  });
  const query = useQuery({
    queryKey: ["creative-planner"],
    queryFn: () => getCreativePlanner(),
    refetchInterval: 30000,
  });
  return (
    <ContentPlanner
      assistantName={workspace.data?.hostedIncluded ? "Benny" : "Claude"}
      items={query.data?.ideas || []}
      loadingIdeas={query.isPending}
      ideasError={query.error?.message}
      onRetryIdeas={() => void query.refetch()}
      onSaveIdea={async (item) => {
        await saveCreativeIdea({ data: item });
        await client.invalidateQueries({ queryKey: ["creative-planner"] });
        await client.invalidateQueries({ queryKey: ["content-brain"] });
      }}
      onAskAgent={(prompt) => {
        if (workspace.data?.hostedIncluded) onAskAgent(prompt);
        else
          void navigator.clipboard
            .writeText(creativeClaudePrompt(prompt, workspace.data?.workspaceId))
            .then(() => toast.success("Prompt copied. Paste it into your connected Claude."))
            .catch(() => toast.error("Your browser could not copy the prompt."));
      }}
    />
  );
}
