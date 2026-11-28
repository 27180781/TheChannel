// Operator-controlled toggles reported by GET /api/channel/{slug}/info. Every
// key is optional: an older backend (or a stale cached response) omits them, and
// the UI must then behave as if the features are on rather than hiding controls.
export interface ChannelFeatureFlags {
  reactions?: boolean;
  fileUploads?: boolean;
  reports?: boolean;
  scheduledMessages?: boolean;
}

export interface Channel {
  // The backend serialises the channel slug into the "id" field (as a string).
  id?: string;
  name?: string;
  description?: string;
  created_at?: string;
  logoUrl?: string;
  views?: number;
  require_auth_for_view_files?: boolean;
  contact_us?: string;
  features?: ChannelFeatureFlags;
  // Search-engine settings (backend/channel_seo.go). Absent means listed,
  // with the name and description as the search result's text.
  require_auth?: boolean;
  /** Locked to the owner's list of emails (backend/viewers.go). */
  viewers_only?: boolean;
  seo_hidden?: boolean;
  seo_title?: string;
  seo_description?: string;
  // Listed in the public channels directory (backend/public_channels.go).
  public_listed?: boolean;
  /** A view count beside every post (features.countViews). */
  count_views?: boolean;
  /** Paid add-ons in force (backend/channel_addons.go). */
  addons?: { no_credit?: boolean; no_ads?: boolean };
}

/** The search part of a channel edit, as the backend's request names it. */
export interface ChannelSeoSettings {
  seoHidden: boolean;
  seoTitle: string;
  seoDescription: string;
}
