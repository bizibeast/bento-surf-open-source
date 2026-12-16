import { beforeEach, expect, it, vi } from "vitest";
import { buildManualCandidates, onboardingBriefSchema } from "./brief";
const mocks = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  generate: vi.fn(),
  activateRpc: vi.fn(),
  hasSession: true,
  profile: {} as Record<string, unknown>,
  postingSchedule: null as { timezone: string } | null,
  request: { cf: {} as { timezone?: string }, headers: new Headers() },
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => mocks.request }));
vi.mock("../billing-checkout.server", () => ({
  checkoutEligibility: async () => ({ trialEligible: false }),
}));
vi.mock("../billing-availability.functions", () => ({
  fullyManagedCheckoutAvailable: () => false,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (handler: unknown) => handler,
  createServerFn: () => {
    let validate = (value: unknown) => value;
    const chain = {
      middleware: () => chain,
      validator: (schema: (value: unknown) => unknown) => {
        validate = schema;
        return chain;
      },
      handler:
        (handler: (input: { context: { userId: string }; data: unknown }) => unknown) =>
        (input?: { data?: unknown }) =>
          handler({ context: { userId: "workspace" }, data: validate(input?.data) }),
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("../request-security.server", () => ({ enforceRequestRateLimit: vi.fn() }));
vi.mock("../plan.server", () => ({
  getPlan: vi.fn(),
  isSelfHostedEdition: vi.fn(),
  requirePlanEntitlement: vi.fn(),
}));
vi.mock("../public-profile-cache.server", () => ({ clearPublicProfileCache: vi.fn() }));
vi.mock("../username-alias.server", () => ({
  resolvePublicUsername: vi.fn().mockResolvedValue(null),
}));
vi.mock("./export.server", () => ({
  readOnboardingExport: vi.fn().mockResolvedValue({ brain: [], drafts: [] }),
}));
vi.mock("./generation.server", () => ({ processOnboardingGeneration: mocks.generate }));
vi.mock("./evidence.server", () => ({
  loadOnboardingEvidence: vi
    .fn()
    .mockResolvedValue({ profiles: [], postCount: 0, standout: null, inspirations: [] }),
}));
vi.mock("./session.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./session.server")>();
  return {
    ...actual,
    requireOnboardingPreview: async () => mocks.row,
    readOnboardingSession: async () => (mocks.hasSession ? mocks.row : null),
    onboardingDb: {
      rpc: mocks.activateRpc,
      from: (table: string) => {
        let patch: Record<string, unknown> = {};
        const query = {
          update: (value: Record<string, unknown>) => {
            patch = value;
            return query;
          },
          eq: () => query,
          select: () => query,
          single: async () => ({ data: mocks.profile, error: null }),
          limit: async () => ({ data: [], error: null }),
          upsert: async (value: Record<string, unknown>) => {
            mocks.row = {
              ...value,
              revision: 0,
              step: 0,
              status: "draft",
              job_status: "idle",
              generation_count: 0,
            };
            mocks.hasSession = true;
            return { error: null };
          },
          maybeSingle: async () => {
            if (table === "social_posting_schedules")
              return { data: mocks.postingSchedule, error: null };
            Object.assign(mocks.row, patch);
            return { data: mocks.row, error: null };
          },
        };
        return query;
      },
    },
  };
});
import {
  prepareOnboarding,
  approveOnboarding,
  saveOnboarding,
  editOnboardingCandidates,
  exportOnboardingContent,
  activateOnboarding,
  getOnboarding,
} from "./functions";
it("retains server-owned media and personalization when a client spoofs draft fields", async () => {
  const candidates = buildManualCandidates(onboardingBriefSchema.parse({}));
  candidates.personalization = {
    generation: 1,
    status: "ready",
    profileCount: 1,
    postCount: 2,
    note: "Built from owned sources.",
  };
  candidates.drafts = [
    {
      title: "Checked draft",
      body: "A supported lesson.",
      platform: "linkedin",
      mediaIds: ["11111111-1111-4111-8111-111111111111"],
      mediaPreview: {
        mediaId: "11111111-1111-4111-8111-111111111111",
        url: "https://cdn.bento.surf/owned.jpg",
        alt: "Owned image",
        sourceUrl: null,
      },
    },
  ];
  mocks.row.candidates = candidates;
  const supplied = structuredClone(candidates);
  supplied.personalization!.note = "Client forged this status";
  supplied.brainEvidence!.method = "independent_source_review";
  supplied.drafts[0].mediaIds = ["22222222-2222-4222-8222-222222222222"];
  supplied.drafts[0].mediaPreview!.url = "https://example.com/spoof.jpg";
  const edited = await editOnboardingCandidates({ data: { revision: 4, candidates: supplied } });
  expect(edited.candidates?.drafts[0].mediaIds).toEqual(candidates.drafts[0].mediaIds);
  expect(edited.candidates?.drafts[0].mediaPreview).toEqual(candidates.drafts[0].mediaPreview);
  expect(edited.candidates?.personalization).toEqual(candidates.personalization);
  expect(edited.candidates?.brainEvidence?.method).toBe("creator_answers");
});

it("does not show or activate unsupported legacy Brain as confirmed onboarding evidence", async () => {
  const original = structuredClone(mocks.row.candidates) as ReturnType<
    typeof buildManualCandidates
  >;
  original.brain[0].content = "I earned money from an app I only reviewed.";
  original.personalization = {
    generation: 1,
    status: "ready",
    profileCount: 1,
    postCount: 1,
    note: "Legacy inference",
  };
  mocks.row.candidates = original;
  mocks.row.status = "prepared";
  mocks.row.approved_revision = 4;
  const { sessionView } = await import("./session.server");
  const visible = sessionView(mocks.row);
  expect(JSON.stringify(visible.candidates?.brain)).not.toContain("I earned money");
  expect(visible.candidates?.deferredBrain).toEqual(original.brain);
  await expect(activateOnboarding()).rejects.toThrow("earlier generated Brain");
  expect(mocks.activateRpc).not.toHaveBeenCalled();
  await expect(
    approveOnboarding({ data: { revision: 4, candidates: original, allowPartial: true } }),
  ).rejects.toThrow("Save your latest");
  const saved = await editOnboardingCandidates({ data: { revision: 4, candidates: original } });
  expect(saved.candidates?.brainEvidence?.method).toBe("creator_answers");
  expect(JSON.stringify(saved.candidates?.brain)).not.toContain("I earned money");
  expect(saved.candidates?.deferredBrain).toEqual(original.brain);
  expect(mocks.generate).not.toHaveBeenCalled();
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasSession = true;
  mocks.profile = {
    username: "ari_studio",
    account_timezone: null,
    analytics_timezone: "Asia/Calcutta",
  };
  mocks.postingSchedule = null;
  mocks.request = { cf: {}, headers: new Headers() };
  const brief = onboardingBriefSchema.parse({
    displayName: "Ari",
    username: "ari_studio",
    expertise: "Photography",
    audience: "Beginners",
    platform: "instagram",
  });
  mocks.row = {
    workspace_id: "workspace",
    revision: 4,
    step: 3,
    brief,
    candidates: {
      ...buildManualCandidates(brief),
      drafts: [{ title: "Earlier idea", body: "Creator's legacy script and edits" }],
    },
    status: "draft",
    job_status: "ready",
    job_attempts: 2,
    generation_count: 2,
    job_error: null,
  };
});

it("initializes setup with the saved India timezone instead of a server UTC default", async () => {
  mocks.hasSession = false;
  const result = await getOnboarding({ data: { browserTimeZone: "UTC" } });
  expect(result.timezone).toBe("Asia/Calcutta");
  expect(result.session.brief.timezone).toBe("Asia/Calcutta");
});

it("returns the current workspace timezone when a legacy setup brief contains UTC", async () => {
  expect((mocks.row.brief as { timezone: string }).timezone).toBe("UTC");
  const result = await getOnboarding({ data: { browserTimeZone: "UTC" } });
  expect(result.timezone).toBe("Asia/Calcutta");
  expect(result.session.brief.timezone).toBe("UTC");
});

it("detects a new workspace timezone from the browser and falls back to the edge location", async () => {
  mocks.hasSession = false;
  mocks.profile = { username: "ari_studio" };
  expect(
    (await getOnboarding({ data: { browserTimeZone: "Asia/Kolkata" } })).session.brief.timezone,
  ).toBe("Asia/Kolkata");
  mocks.hasSession = false;
  mocks.request.cf.timezone = "Asia/Kolkata";
  expect((await getOnboarding()).session.brief.timezone).toBe("Asia/Kolkata");
});
it("lets an exhausted legacy preparation explicitly continue without applying or deleting its draft copy", async () => {
  const earlier = structuredClone(mocks.row.candidates);
  await expect(prepareOnboarding({ data: { revision: 4, generate: true } })).rejects.toThrow(
    /allowance/,
  );
  const manual = await prepareOnboarding({ data: { revision: 4, generate: false } });
  expect(manual.generationCount).toBe(2);
  expect(manual.candidates?.drafts).toEqual([]);
  expect(manual.candidates?.deferredDrafts).toEqual((earlier as { drafts: unknown[] }).drafts);
  expect(mocks.generate).not.toHaveBeenCalled();
  // Postgres JSONB can return keys in a different order than schema-parsed input.
  mocks.row.candidates = Object.fromEntries(
    Object.entries(mocks.row.candidates as Record<string, unknown>).reverse(),
  );
  await expect(
    approveOnboarding({
      data: { revision: 4, candidates: manual.candidates, allowPartial: false },
    }),
  ).rejects.toThrow(/without starter drafts/);
  const approved = await approveOnboarding({
    data: { revision: 4, candidates: manual.candidates, allowPartial: true },
  });
  expect(approved.status).toBe("prepared");
  expect(approved.candidates?.drafts).toEqual([]);
  expect(approved.candidates?.deferredDrafts).toEqual(manual.candidates?.deferredDrafts);
  const repeated = await prepareOnboarding({ data: { revision: 4, generate: false } });
  expect(repeated.candidates?.deferredDrafts).toEqual(manual.candidates?.deferredDrafts);
});

it("retains deferred copy through changed answers, fresh preparation and export while invalidating stale drafts and Brain", async () => {
  const manual = await prepareOnboarding({ data: { revision: 4, generate: false } });
  const deferred = structuredClone(manual.candidates!.deferredDrafts);
  const edited = await editOnboardingCandidates({
    data: {
      revision: manual.revision,
      candidates: {
        ...manual.candidates!,
        brain: manual.candidates!.brain.map((item) =>
          item.kind === "instruction" ? { ...item, content: "Old custom voice" } : item,
        ),
      },
    },
  });
  const withDraft = await editOnboardingCandidates({
    data: {
      revision: edited.revision,
      candidates: {
        ...edited.candidates!,
        drafts: [
          {
            title: "Stale active post",
            body: "An argument for the old audience",
            platform: "linkedin",
            format: "post",
          },
        ],
      },
    },
  });
  const changed = await saveOnboarding({
    data: {
      revision: withDraft.revision,
      step: 3,
      brief: {
        ...manual.brief,
        voice: "Concise and specific",
        platform: "linkedin",
        audience: "Experienced editors",
      },
    },
  });
  expect(changed.candidates?.deferredDrafts).toEqual(deferred);
  expect(changed.candidates?.drafts).toEqual([]);
  expect(changed.candidates?.brain.find((item) => item.kind === "instruction")?.content).toContain(
    "Concise and specific",
  );
  expect(
    changed.candidates?.brain.find((item) => item.kind === "instruction")?.content,
  ).not.toContain("Old custom voice");
  expect(changed.candidates?.brain.find((item) => item.kind === "profile")?.content).toContain(
    "Experienced editors",
  );
  expect(changed.jobStatus).toBe("idle");
  expect(mocks.row.approved_revision).toBeNull();
  expect(mocks.row.job_lease).toBeNull();
  const rebuilt = await prepareOnboarding({
    data: { revision: changed.revision, generate: false },
  });
  expect(rebuilt.candidates?.deferredDrafts).toEqual(deferred);
  expect(rebuilt.generationCount).toBe(2);
  const exported = JSON.parse(await exportOnboardingContent());
  expect(exported.preparation.deferredDrafts).toEqual(deferred);
  expect(exported.preparation.drafts).toEqual([]);
  expect(exported.brief.platform).toBe("linkedin");
  expect(mocks.generate).not.toHaveBeenCalled();
});
it("preserves the server's deferred archive when a Brain edit omits or clears the read-only field", async () => {
  const manual = await prepareOnboarding({ data: { revision: 4, generate: false } });
  const { deferredDrafts, ...withoutArchive } = manual.candidates!;
  const edited = await editOnboardingCandidates({
    data: {
      revision: manual.revision,
      candidates: {
        ...withoutArchive,
        brain: withoutArchive.brain.map((item) =>
          item.kind === "instruction" ? { ...item, content: "My updated voice" } : item,
        ),
      },
    },
  });
  expect(edited.candidates?.deferredDrafts).toEqual(deferredDrafts);
  const approved = await approveOnboarding({
    data: { revision: edited.revision, candidates: edited.candidates, allowPartial: true },
  });
  expect(approved.status).toBe("prepared");
  const cleared = await editOnboardingCandidates({
    data: { revision: edited.revision, candidates: { ...edited.candidates!, deferredDrafts: [] } },
  });
  expect(cleared.candidates?.deferredDrafts).toEqual(deferredDrafts);
});

it("keeps a prepared review valid when only the setup step is saved", async () => {
  mocks.row.status = "prepared";
  mocks.row.approved_revision = 2;
  const saved = await saveOnboarding({
    data: { revision: 4, step: 4, brief: mocks.row.brief },
  });
  expect(saved.status).toBe("prepared");
  expect(mocks.row.approved_revision).toBe(5);
});

it("recovers an older prepared approval before activating a granted workspace", async () => {
  mocks.row.status = "prepared";
  mocks.row.approved_revision = 2;
  mocks.activateRpc.mockImplementation(async () => {
    expect(mocks.row.approved_revision).toBe(4);
    mocks.row.status = "applied";
    return { error: null };
  });
  const activated = await activateOnboarding();
  expect(mocks.activateRpc).toHaveBeenCalledOnce();
  expect(activated.status).toBe("applied");
});
