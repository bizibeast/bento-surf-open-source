import { requirePlanEntitlement } from "./plan.server";
import { entitlementUpgradeMessage, type EntitlementKey } from "./plans";

export function requireContentWorkspace(userId: string, entitlement: EntitlementKey = "brain") {
  return requirePlanEntitlement(userId, entitlement, entitlementUpgradeMessage(entitlement));
}

/** Stored memory belongs to Creator. This never authorizes managed inference. */
export function requireCreatorMemory(userId: string) {
  return requireContentWorkspace(userId, "discover");
}
