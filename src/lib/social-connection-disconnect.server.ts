// Keep the stable account ID so saved automations survive disconnect/reconnect.
// A provider data-deletion request still uses the separate hard-delete path.
export const disconnectedSocialConnection = {
  status: "revoked" as const,
  access_token: "",
  refresh_token: null,
  facebook_user_access_token: null,
  token_expires_at: null,
  token_refresh_lease_id: null,
  token_refresh_lease_until: null,
  connection_health: "action_required" as const,
  webhook_fields: [],
  last_verified_at: null,
  last_health_check_at: null,
  reauth_required: true,
  provider_error_code: "account_disconnected",
  last_error: "Account disconnected. Reconnect to resume your saved automations.",
};
