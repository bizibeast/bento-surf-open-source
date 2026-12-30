import type { SocialContentInsight } from "./social-content-insights.server";
import { socialMetricValue } from "./social-insights-metrics";

export function instagramVideoSummary(content: SocialContentInsight[]) {
  const videos = content.filter(
    (post) => post.provider === "instagram" && post.contentType === "video",
  );
  const summarize = (
    key: "views" | "engagements" | "watchSeconds" | "averageWatchSeconds" | "skipRate",
    median = false,
  ) => {
    const values = videos
      .flatMap((post) => {
        const value = socialMetricValue(
          key === "views" || key === "engagements" ? post[key] : post.detailMetrics?.[key],
        );
        return value === undefined ? [] : [value];
      })
      .sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    return {
      count: values.length,
      value: !values.length
        ? undefined
        : median
          ? values.length % 2
            ? values[middle]
            : (values[middle - 1] + values[middle]) / 2
          : values.reduce((a, b) => a + b, 0),
    };
  };
  return {
    count: videos.length,
    views: summarize("views"),
    engagements: summarize("engagements"),
    watchSeconds: summarize("watchSeconds"),
    averageWatchSeconds: summarize("averageWatchSeconds", true),
    skipRate: summarize("skipRate", true),
  };
}
