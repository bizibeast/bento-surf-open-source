// Keep unapproved scopes out of regular OAuth and shared workspaces.
export function canUseMetaDiscover(actor: string, owner: string) {
  return (
    !!actor &&
    actor === owner &&
    (process.env.META_DISCOVER_TEST_USER_IDS || "").split(",").some((id) => id.trim() === actor)
  );
}
