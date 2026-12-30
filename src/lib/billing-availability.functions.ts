import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";

// Retired for new sales. Retain the API for historical billing clients; environment
// flags cannot reopen the managed offer. Existing contracts are reconciled separately.
export const fullyManagedCheckoutAvailable = createServerOnlyFn(() => false);

export const getFullyManagedCheckoutAvailability = createServerFn({ method: "GET" }).handler(() =>
  fullyManagedCheckoutAvailable(),
);
