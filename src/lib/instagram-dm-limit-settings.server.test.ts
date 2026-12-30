import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), entitlement: vi.fn(), rateLimit: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
vi.mock("./plan.server", () => ({ requirePlanEntitlement: mocks.entitlement }));
vi.mock("./request-security.server", () => ({ enforceRequestRateLimit: mocks.rateLimit }));

import {
  readInstagramDmHourlyLimit,
  writeInstagramDmHourlyLimit,
} from "./instagram-dm-limit-settings.server";

const owner = "00000000-0000-4000-8000-000000000001";
const connectionId = "00000000-0000-4000-8000-000000000002";

beforeEach(() => vi.resetAllMocks());

describe("Instagram hourly limit service", () => {
  it("reads only the requested connection from the owner's service-only status RPC", async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        { connection_id: "other", hourly_limit: 100, used_this_hour: 0, queued: 0 },
        {
          connection_id: connectionId,
          hourly_limit: 20,
          used_this_hour: "20",
          queued: "4",
          next_attempt_at: "2030-01-01T00:00:00Z",
        },
      ],
      error: null,
    });
    await expect(readInstagramDmHourlyLimit(owner, { connectionId })).resolves.toEqual({
      connectionId,
      hourlyLimit: 20,
      usedThisHour: 20,
      queued: 4,
      nextAttemptAt: "2030-01-01T00:00:00Z",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("instagram_dm_delivery_status", { p_user_id: owner });
  });

  it("does not return another account's status when the requested connection is unavailable", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ connection_id: "other", hourly_limit: 100 }],
      error: null,
    });
    await expect(readInstagramDmHourlyLimit(owner, { connectionId })).rejects.toThrow(
      "Instagram connection not found",
    );
  });

  it("keeps read errors private", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "private database details" } });
    await expect(readInstagramDmHourlyLimit(owner, { connectionId })).rejects.toThrow(
      "Unable to load the limit for this Instagram account.",
    );
  });

  it.each([2, 20, 250])("saves %i through the atomic owner-scoped setter", async (hourlyLimit) => {
    mocks.rpc.mockResolvedValue({ data: hourlyLimit, error: null });
    await expect(
      writeInstagramDmHourlyLimit(owner, { connectionId, hourlyLimit }),
    ).resolves.toEqual({ connectionId, hourlyLimit });
    expect(mocks.rpc).toHaveBeenCalledWith("set_instagram_dm_hourly_limit", {
      p_user_id: owner,
      p_connection_id: connectionId,
      p_hourly_limit: hourlyLimit,
    });
  });

  it.each([null, 21])("does not report a write as saved when the RPC returns %s", async (data) => {
    mocks.rpc.mockResolvedValue({ data, error: null });
    await expect(
      writeInstagramDmHourlyLimit(owner, { connectionId, hourlyLimit: 20 }),
    ).rejects.toThrow("Unable to save");
  });

  it("propagates ownership/provider rejection without database details", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { message: "Instagram connection not found" },
    });
    await expect(
      writeInstagramDmHourlyLimit(owner, { connectionId, hourlyLimit: 20 }),
    ).rejects.toThrow("Unable to save the limit for this Instagram account.");
  });

  it.each([1, 251, 2.5, "20", null])(
    "rejects invalid limit %s before accessing the database",
    async (hourlyLimit) => {
      await expect(
        writeInstagramDmHourlyLimit(owner, { connectionId, hourlyLimit }),
      ).rejects.toThrow();
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );

  it.each(["read", "write"])("rejects caller-supplied identity fields on %s", async (mode) => {
    const operation = mode === "read" ? readInstagramDmHourlyLimit : writeInstagramDmHourlyLimit;
    await expect(
      operation(owner, {
        connectionId,
        ...(mode === "write" ? { hourlyLimit: 20 } : {}),
        userId: "other",
      }),
    ).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(["read", "write"])("enforces plan and rate limits before %s", async (mode) => {
    const operation = mode === "read" ? readInstagramDmHourlyLimit : writeInstagramDmHourlyLimit;
    const input = { connectionId, ...(mode === "write" ? { hourlyLimit: 20 } : {}) };
    mocks.entitlement.mockRejectedValueOnce(new Error("Unavailable plan"));
    await expect(operation(owner, input)).rejects.toThrow("Unavailable plan");
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rateLimit.mockRejectedValueOnce(new Error("Too many requests"));
    await expect(operation(owner, input)).rejects.toThrow("Too many requests");
    expect(mocks.entitlement).toHaveBeenCalledWith(owner, "instagramAutoDM", expect.any(String));
    expect(mocks.rateLimit).toHaveBeenCalledWith(
      "PUBLIC_API_RATE_LIMITER",
      `instagram-dm-limit-${mode}`,
      owner,
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
