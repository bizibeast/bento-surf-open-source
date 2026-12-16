import { describe, expect, it, vi } from "vitest";
import { hostnameFromRequestHost, isBentoLandingHost, normalizeHostname } from "./custom-domain";

describe("normalizeHostname", () => {
  it("normalizes a hostname and an origin URL", () => {
    expect(normalizeHostname(" Links.Example.COM. ")).toBe("links.example.com");
    expect(normalizeHostname("https://links.example.com/ ")).toBe("links.example.com");
  });

  it.each(["localhost", "example.com/path", "bad_domain.com", "https://example.com/a", "a.test"])(
    "rejects %s",
    (value) => expect(() => normalizeHostname(value)).toThrow(),
  );
});

describe("hostnameFromRequestHost", () => {
  it("removes a port and normalizes case", () => {
    expect(hostnameFromRequestHost("Portfolio.Example.com:8080")).toBe("portfolio.example.com");
  });
});

it("recognizes configured instance origins during app routing", () => {
  vi.stubEnv("VITE_APP_URL", "https://dashboard.example.com");
  vi.stubEnv("VITE_PUBLIC_URL", "https://profiles.example.com");
  try {
    expect(isBentoLandingHost("dashboard.example.com")).toBe(true);
    expect(isBentoLandingHost("profiles.example.com")).toBe(true);
    expect(isBentoLandingHost("creator.example.com")).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});
