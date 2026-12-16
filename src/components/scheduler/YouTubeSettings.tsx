import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { getYouTubeOptions, saveYouTubeChannelKeywords } from "@/lib/youtube.functions";
import { youtubeTagsLength, type YouTubeUploadSettings } from "@/lib/youtube-settings";
import { micro } from "@/lib/micro-app-ui";

type Values = Partial<YouTubeUploadSettings>;
type Props = { connectionId?: string; value: Values; onChange: (value: Values) => void };
const inputClass = `mt-1 w-full ${micro.input}`;

function CommaSeparatedInput({
  value,
  onChange,
  ...props
}: {
  value: string[];
  onChange: (value: string[]) => void;
  "aria-label": string;
  placeholder: string;
  className: string;
}) {
  const [text, setText] = useState(value.join(", "));
  const canonical = value.join(", ");
  useEffect(() => {
    setText((current) =>
      current
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .join(", ") === canonical
        ? current
        : canonical,
    );
  }, [canonical]);
  return (
    <input
      {...props}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(
          event.target.value
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean),
        );
      }}
    />
  );
}

export function YouTubeSettings({ connectionId, value, onChange }: Props) {
  const [region, setRegion] = useState(() => {
    try {
      return (
        new Intl.Locale(typeof navigator === "undefined" ? "und" : navigator.language).maximize()
          .region || ""
      );
    } catch {
      return "";
    }
  });
  const [pageToken, setPageToken] = useState("");
  const [translationLanguage, setTranslationLanguage] = useState("");
  const [keywords, setKeywords] = useState<string | null>(null);
  const options = useQuery({
    queryKey: ["youtube-upload-options", connectionId, region, pageToken],
    queryFn: () =>
      getYouTubeOptions({
        data: {
          connectionId: connectionId!,
          ...(region ? { regionCode: region } : {}),
          ...(pageToken ? { pageToken } : {}),
        },
      }),
    enabled: Boolean(connectionId),
    staleTime: 10 * 60_000,
    retry: false,
  });
  const saveKeywords = useMutation({
    mutationFn: () =>
      saveYouTubeChannelKeywords({
        data: {
          connectionId: connectionId!,
          keywords: keywords ?? options.data?.channelKeywords ?? "",
        },
      }),
    onSuccess: () => {
      toast.success("YouTube channel keywords saved");
      void options.refetch();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const patch = (change: Partial<Values>) => onChange({ ...value, ...change });
  const languages = options.data?.languages || [];
  const languageSelect = (
    label: string,
    selected: string,
    change: (s: string) => void,
    optional = true,
  ) => (
    <label className="block text-xs font-semibold text-muted-foreground">
      {label}
      <input
        aria-label={label}
        list="youtube-languages"
        value={selected}
        placeholder={optional ? "Use YouTube default" : "Choose a language"}
        onChange={(event) => change(event.target.value)}
        className={inputClass}
      />
    </label>
  );
  const booleanSelect = (
    key:
      | "selfDeclaredMadeForKids"
      | "containsSyntheticMedia"
      | "hasPaidProductPlacement"
      | "embeddable"
      | "publicStatsViewable"
      | "notifySubscribers",
    label: string,
    defaultLabel = "Use YouTube default",
  ) => (
    <label className="block text-xs font-semibold text-muted-foreground">
      {label}
      <select
        aria-label={label}
        value={value[key] === undefined ? "default" : String(value[key])}
        onChange={(event) =>
          patch({
            [key]: event.target.value === "default" ? undefined : event.target.value === "true",
          })
        }
        className={`scheduler-select ${inputClass}`}
      >
        <option value="default">{defaultLabel}</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    </label>
  );
  const captions = value.captions || [];
  return (
    <section
      aria-label="YouTube publishing settings"
      className="mt-5 space-y-4 rounded-xl border border-border/60 p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">YouTube settings</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Choose settings for this video. Unselected options use YouTube’s defaults.
        </p>
      </div>
      {options.isError && (
        <p role="status" className="text-xs text-destructive">
          {options.error.message}{" "}
          <button type="button" onClick={() => void options.refetch()} className="underline">
            Try again
          </button>
        </p>
      )}
      <datalist id="youtube-languages">
        {languages.map((item) => (
          <option key={item.id} value={item.id}>
            {item.title}
          </option>
        ))}
      </datalist>
      <label className="block text-xs font-semibold text-muted-foreground">
        Tags / keywords
        <CommaSeparatedInput
          aria-label="YouTube tags"
          value={value.tags || []}
          onChange={(tags) => patch({ tags })}
          placeholder="Add tags, separated by commas"
          className={inputClass}
        />
        <span className="mt-1 block font-normal">
          {youtubeTagsLength(value.tags || [])}/500 characters, including separators and quotes for
          phrases.
        </span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-muted-foreground">
          Category region
          <select
            aria-label="YouTube category region"
            value={region}
            onChange={(event) => setRegion(event.target.value)}
            className={`scheduler-select ${inputClass}`}
          >
            <option value="">Choose a region</option>
            {options.data?.regions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-semibold text-muted-foreground">
          Category
          <select
            aria-label="YouTube category"
            value={value.categoryId || ""}
            onChange={(event) => patch({ categoryId: event.target.value || undefined })}
            className={`scheduler-select ${inputClass}`}
          >
            <option value="">Use YouTube default</option>
            {value.categoryId &&
              !options.data?.categories.some((item) => item.id === value.categoryId) && (
                <option value={value.categoryId}>Selected category ({value.categoryId})</option>
              )}
            {options.data?.categories.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        {booleanSelect("selfDeclaredMadeForKids", "Made for kids", "Use channel audience setting")}
        {booleanSelect("containsSyntheticMedia", "Realistic altered or synthetic content")}
        {booleanSelect("hasPaidProductPlacement", "Paid promotion")}
      </div>
      <details className="space-y-3">
        <summary className="cursor-pointer text-sm font-semibold">More YouTube options</summary>
        <div className="grid gap-3 pt-3 sm:grid-cols-2">
          {languageSelect("Title and description language", value.defaultLanguage || "", (s) =>
            patch({ defaultLanguage: s || undefined }),
          )}
          {languageSelect("Audio language", value.defaultAudioLanguage || "", (s) =>
            patch({ defaultAudioLanguage: s || undefined }),
          )}
          <label className="block text-xs font-semibold text-muted-foreground">
            License
            <select
              aria-label="YouTube license"
              value={value.license || ""}
              onChange={(event) =>
                patch({ license: (event.target.value as Values["license"]) || undefined })
              }
              className={`scheduler-select ${inputClass}`}
            >
              <option value="">Use YouTube default</option>
              <option value="youtube">Standard YouTube license</option>
              <option value="creativeCommon">Creative Commons Attribution</option>
            </select>
          </label>
          {booleanSelect("embeddable", "Allow embedding")}
          {booleanSelect("publicStatsViewable", "Show extended statistics publicly")}
          {booleanSelect("notifySubscribers", "Notify subscribers")}
          <label className="block text-xs font-semibold text-muted-foreground">
            Recording date
            <input
              aria-label="YouTube recording date"
              type="date"
              value={value.recordingDate?.slice(0, 10) || ""}
              onChange={(event) =>
                patch({
                  recordingDate: event.target.value ? `${event.target.value}T00:00:00Z` : undefined,
                })
              }
              className={inputClass}
            />
          </label>
          <label className="block text-xs font-semibold text-muted-foreground">
            Publish on YouTube at (UTC)
            <input
              aria-label="YouTube publish time UTC"
              type="datetime-local"
              value={value.publishAt ? new Date(value.publishAt).toISOString().slice(0, 16) : ""}
              onChange={(event) =>
                patch({ publishAt: event.target.value ? `${event.target.value}:00Z` : undefined })
              }
              className={inputClass}
            />
            <span className="mt-1 block font-normal">
              Optional. Choose Private visibility and a time after Bento uploads the video. YouTube
              will make it public then.
            </span>
          </label>
        </div>
        <label className="block text-xs font-semibold text-muted-foreground">
          Brand partner channel
          <input
            aria-label="YouTube brand partner"
            value={value.brandPartner?.channelHandle || value.brandPartner?.channelId || ""}
            onChange={(event) => {
              const s = event.target.value.trim();
              patch({
                brandPartner: s
                  ? s.startsWith("@")
                    ? { channelHandle: s }
                    : { channelId: s }
                  : undefined,
              });
            }}
            placeholder="@brandhandle or UC… channel ID"
            className={inputClass}
          />
          <span className="mt-1 block font-normal">
            Optional. Links this video to the brand and grants brand partner access. YouTube also
            marks it as paid promotion.
          </span>
        </label>
        <fieldset className="space-y-3 rounded-lg border border-border/60 p-3">
          <legend className="px-1 text-xs font-semibold">Translated titles and descriptions</legend>
          {Object.entries(value.localizations || {}).map(([code, text]) => (
            <div key={code} className="space-y-2">
              <div className="flex justify-between text-xs">
                <span>{languages.find((item) => item.id === code)?.title || code}</span>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    const next = { ...value.localizations };
                    delete next[code];
                    patch({ localizations: next });
                  }}
                >
                  Remove translation
                </button>
              </div>
              <input
                aria-label={`Translated title ${code}`}
                value={text.title}
                maxLength={100}
                onChange={(event) =>
                  patch({
                    localizations: {
                      ...value.localizations,
                      [code]: { ...text, title: event.target.value },
                    },
                  })
                }
                placeholder="Translated title"
                className={inputClass}
              />
              <textarea
                aria-label={`Translated description ${code}`}
                value={text.description}
                maxLength={5_000}
                onChange={(event) =>
                  patch({
                    localizations: {
                      ...value.localizations,
                      [code]: { ...text, description: event.target.value },
                    },
                  })
                }
                placeholder="Translated description"
                className={inputClass}
              />
            </div>
          ))}
          {languageSelect(
            "Translation language",
            translationLanguage,
            setTranslationLanguage,
            false,
          )}
          <button
            type="button"
            disabled={!translationLanguage || Boolean(value.localizations?.[translationLanguage])}
            className="text-xs font-semibold underline disabled:opacity-50"
            onClick={() => {
              patch({
                localizations: {
                  ...value.localizations,
                  [translationLanguage]: { title: "", description: "" },
                },
              });
              setTranslationLanguage("");
            }}
          >
            Add translation
          </button>
        </fieldset>
        <fieldset
          disabled={!options.data?.canManage}
          className="space-y-3 rounded-lg border border-border/60 p-3 disabled:opacity-60"
        >
          <legend className="px-1 text-xs font-semibold">Playlists and captions</legend>
          {!options.data?.canManage && (
            <p className="text-xs">
              Reconnect YouTube from Connected accounts and approve video management access to use
              these options.
            </p>
          )}
          {options.data?.playlists.map((item) => (
            <label key={item.id} className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={value.playlistIds?.includes(item.id) || false}
                onChange={(event) =>
                  patch({
                    playlistIds: event.target.checked
                      ? [...(value.playlistIds || []), item.id]
                      : value.playlistIds?.filter((id) => id !== item.id),
                  })
                }
              />
              {item.title}
            </label>
          ))}
          {options.data?.nextPageToken && (
            <button
              type="button"
              className="text-xs underline"
              onClick={() => setPageToken(options.data!.nextPageToken!)}
            >
              More playlists
            </button>
          )}
          {pageToken && (
            <button
              type="button"
              className="ml-3 text-xs underline"
              onClick={() => setPageToken("")}
            >
              First playlists
            </button>
          )}
          <label className="block text-xs font-semibold text-muted-foreground">
            Selected playlist IDs
            <CommaSeparatedInput
              aria-label="YouTube playlist IDs"
              value={value.playlistIds || []}
              onChange={(playlistIds) => patch({ playlistIds })}
              className={inputClass}
              placeholder="Select above or enter IDs separated by commas"
            />
          </label>
          {captions.map((caption, index) => {
            const change = (next: Partial<typeof caption>) =>
              patch({
                captions: captions.map((current, i) =>
                  i === index ? { ...current, ...next } : current,
                ),
              });
            return (
              <div key={index} className="space-y-2 border-t border-border/60 pt-3">
                {languageSelect(
                  `Caption language ${index + 1}`,
                  caption.language,
                  (s) => change({ language: s }),
                  false,
                )}
                <input
                  aria-label={`Caption name ${index + 1}`}
                  value={caption.name}
                  placeholder="Track name (optional)"
                  maxLength={150}
                  onChange={(event) => change({ name: event.target.value })}
                  className={inputClass}
                />
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={caption.isDraft}
                    onChange={(event) => change({ isDraft: event.target.checked })}
                  />
                  Keep this caption track as a draft
                </label>
                <textarea
                  aria-label={`Caption content ${index + 1}`}
                  value={caption.content}
                  onChange={(event) => change({ content: event.target.value })}
                  placeholder="Paste timed SRT or WebVTT subtitles"
                  maxLength={128_000}
                  rows={5}
                  className={inputClass}
                />
                <button
                  type="button"
                  className="text-xs underline"
                  onClick={() => patch({ captions: captions.filter((_, i) => i !== index) })}
                >
                  Remove caption track
                </button>
              </div>
            );
          })}
          <button
            type="button"
            disabled={captions.length >= 10}
            className="text-xs font-semibold underline disabled:opacity-50"
            onClick={() =>
              patch({
                captions: [...captions, { language: "", name: "", isDraft: false, content: "" }],
              })
            }
          >
            Add caption track
          </button>
        </fieldset>
        <details className="rounded-lg border border-border/60 p-3">
          <summary className="cursor-pointer text-xs font-semibold">Channel keywords</summary>
          <p className="mt-2 text-xs text-muted-foreground">
            These keywords apply to your entire connected channel. Save them separately from this
            video. Use quotes around phrases.
          </p>
          <textarea
            aria-label="YouTube channel keywords"
            value={keywords ?? options.data?.channelKeywords ?? ""}
            onChange={(event) => setKeywords(event.target.value)}
            maxLength={500}
            rows={3}
            className={inputClass}
          />
          <button
            type="button"
            disabled={!options.data?.canManage || saveKeywords.isPending || keywords === null}
            onClick={() => saveKeywords.mutate()}
            className="mt-2 text-xs font-semibold underline disabled:opacity-50"
          >
            {saveKeywords.isPending ? "Saving…" : "Save channel keywords"}
          </button>
        </details>
        <p className="text-xs leading-5 text-muted-foreground">
          YouTube’s native title and thumbnail A/B tests require{" "}
          <a
            href="https://studio.youtube.com"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            YouTube Studio
          </a>{" "}
          and aren’t available for Shorts. YouTube does not provide a public API for these tests,
          end screens, or cards.
        </p>
      </details>
    </section>
  );
}
