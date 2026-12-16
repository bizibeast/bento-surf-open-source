import { beforeEach, describe, expect, it, vi } from "vitest";
import { COURSE_VIDEO_PATH, handleCourseVideoRequest } from "./course-video.server";

const mocks = vi.hoisted(() => ({ from: vi.fn(), grant: vi.fn(), plan: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock("./commerce-access.server", async (load) => ({
  ...(await load<typeof import("./commerce-access.server")>()),
  resolveCommerceGrantByToken: mocks.grant,
}));
vi.mock("./plan.server", () => ({ getPlan: mocks.plan }));

const token = "active_test_grant_token_123";
const lessonId = "9d711f29-ab52-48eb-ae2d-9970a7fe1b70";
const courseId = "ecf4acfa-305e-4937-a619-0ead9efbee77";
const key = "private/users/creator/store/lesson.mp4";
function fixture() {
  const lesson = {
    product_id: courseId,
    creator_id: "creator",
    is_preview: false,
    position: 0,
    commerce_products: {
      kind: "course",
      creator_id: "creator",
      status: "published",
      settings: { lessons: [{ isPreview: false, video: { key } }] },
    },
  };
  const grant = { product_id: courseId, creator_id: "creator", delivery_snapshot: {} };
  mocks.grant.mockResolvedValue(grant);
  mocks.plan.mockResolvedValue("creator_plus");
  mocks.from.mockImplementation((table) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: table === "commerce_course_lessons" ? lesson : { settings: {} },
      }),
    };
    return query;
  });
  const bucket = {
    head: vi.fn().mockResolvedValue({ size: 8, httpMetadata: { contentType: "video/mp4" } }),
    get: vi.fn().mockResolvedValue({ body: "cde" }),
  };
  const request = (access = token, init?: RequestInit) =>
    handleCourseVideoRequest(
      new Request(`https://bento.test${COURSE_VIDEO_PATH}${access}/${lessonId}`, init),
      { MEDIA_BUCKET: bucket } as unknown as Pick<Env, "MEDIA_BUCKET" | "PUBLIC_API_RATE_LIMITER">,
    );
  return { lesson, grant, bucket, request };
}

describe("course video playback", () => {
  beforeEach(() => vi.clearAllMocks());
  it("streams the requested bytes inline to a learner", async () => {
    const { request, bucket } = fixture();
    const response = await request(token, { headers: { range: "bytes=2-4" } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 2-4/8");
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("content-disposition")).toBe("inline");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("cde");
    expect(bucket.get).toHaveBeenCalledWith(key, { range: { offset: 2, length: 3 } });
    expect((await request(token, { headers: { range: "bytes=10-" } })).status).toBe(416);
  });
  it("allows public playback only for a preview in a published eligible course", async () => {
    const { lesson, request, bucket } = fixture();
    expect((await request("preview")).status).toBe(404);
    lesson.is_preview = true;
    expect((await request("preview")).status).toBe(404);
    lesson.commerce_products.settings.lessons[0].isPreview = true;
    lesson.commerce_products.status = "draft";
    expect((await request("preview")).status).toBe(404);
    lesson.commerce_products.status = "published";
    mocks.plan.mockResolvedValueOnce("free");
    expect((await request("preview")).status).toBe(404);
    expect(bucket.head).not.toHaveBeenCalled();
    expect((await request("preview", { method: "HEAD" })).status).toBe(200);
    expect(bucket.get).not.toHaveBeenCalled();
  });
  it("checks the grant, purchased bundle membership and private object owner", async () => {
    const { request, grant, lesson, bucket } = fixture();
    mocks.grant.mockResolvedValueOnce(null);
    expect((await request()).status).toBe(403);
    grant.product_id = "bundle";
    expect((await request()).status).toBe(403);
    grant.delivery_snapshot = { bundleProductIds: [courseId] };
    lesson.commerce_products.settings.lessons[0].video.key =
      "private/users/another/store/video.mp4";
    expect((await request()).status).toBe(404);
    expect(bucket.head).not.toHaveBeenCalled();
    lesson.commerce_products.settings.lessons[0].video.key = key;
    expect((await request()).status).toBe(200);
  });
});
