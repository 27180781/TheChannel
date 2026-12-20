import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, Observable, Subject } from 'rxjs';
import { Channel, ChannelFeatureFlags, ChannelSeoSettings } from '../models/channel.model';
import { ResponseResult } from '../models/response-result.model';
import { SlugService } from './slug.service';

export type MessageType = 'md' | 'text' | 'image' | 'video' | 'audio' | 'document' | 'other';
export type Reactions = { [key: string]: number }
export interface ChatMessage {
  id?: number;
  type?: MessageType;
  text?: string;
  timestamp?: Date;
  userId?: number | null;
  author?: string;
  authorId?: string;
  last_edit?: Date;
  deleted?: boolean;
  file?: ChatFile;
  views?: number;
  reactions?: Reactions;
  is_ads?: boolean;
  /** Id of one of the channel's tags (ChannelTag), or absent. */
  tag?: string;
}
export type ChatResponse = ChatMessage[];

/** The post the channel's managers pinned, as the bar under the header shows it. */
export interface PinnedMessage {
  id: number;
  /** Plain text, markup removed and shortened by the server. */
  preview: string;
  /** The post's first picture, when it has one. */
  image?: string;
  timestamp?: string;
}

/** A label the channel's managers define; a post may carry one. */
export interface ChannelTag {
  id: string;
  name: string;
  /** #rrggbb */
  color: string;
  /**
   * The tag's newest post that is not deleted; sent only while the channel
   * highlights unread tags. Not part of what the managers save.
   */
  lastId?: number;
}

/** How the feed's tag bar behaves (set on the tags page). */
export interface TagDisplay {
  /** No "all" chip: the feed always shows one tag. */
  hideAll: boolean;
  /** A tag with a post this reader has not opened yet is marked in the bar. */
  highlightUnread: boolean;
}

/**
 * What this browser has read per tag, in localStorage. `b` is the newest post
 * when the reader first saw the channel's tags (older ones never count as
 * unread); `t` is the newest post read per tag.
 */
interface TagSeen {
  b: number;
  t: Record<string, number>;
}

export interface ChatFile {
  url: string;
  filename: string;
  filetype: string;
  /**
   * Pixel size, sent by the upload endpoint only for images whose header it
   * could read. Absent for every other upload, and for anything uploaded
   * before the backend started recording it.
   */
  width?: number;
  height?: number;
}

export interface Attachment {
  file: File;
  url?: string;
  uploadProgress?: number;
  uploading?: boolean;
  embedded?: string;
}

// Messages per page of the channel feed.
export const FEED_PAGE_SIZE = 20;

@Injectable({
  providedIn: 'root'
})
export class ChatService {
  private eventSource!: EventSource;
  // null = not loaded yet; an empty array is a legitimately empty, loaded list.
  private emojis: string[] | null = null;
  private emojisRequest?: Promise<string[]>;
  public channelInfo?: Channel;
  private channelInfoRequest?: Promise<void>;
  // Which channel the cached info / in-flight request belong to, so
  // clearCache can keep them across the route change that loads that very
  // channel (the guard fetches /info before the components mount).
  private channelInfoSlug = '';
  private channelInfoRequestSlug = '';

  /**
   * The channel's tags, in the order the managers set. Kept as one array
   * instance (updated in place on reload) so every card and the filter bar
   * see a save at once.
   */
  readonly tags: ChannelTag[] = [];
  private tagsRequest?: Promise<ChannelTag[]>;
  private tagsSlug = '';

  /** The tag bar's options for this channel. */
  tagDisplay: TagDisplay = { hideAll: false, highlightUnread: false };
  private tagSeen: TagSeen | null = null;

  /** The feed's active tag filter (a tag id), or '' for every post. */
  tagFilter = '';
  /** Asks the feed to switch filter, e.g. from a tag chip on a card. */
  readonly tagFilterRequests = new Subject<string>();

  /** The pinned post, or null when the channel has none (or it is not loaded yet). */
  pinned: PinnedMessage | null = null;
  private pinnedSeq = 0;

  constructor(private http: HttpClient, private slugService: SlugService) { }

  private get slug() { return this.slugService.slug; }

  updateChannelInfo(): Promise<void> {
    // Deduplicated: several components need the channel info (and the feature
    // flags it carries) on the same first paint.
    //
    // The slug is captured when the request is issued and re-checked on
    // arrival: a channel switch can leave the previous channel's /info still in
    // flight, and if it resolves after the new channel's it would otherwise
    // overwrite the wrong channel's info (name, feature flags, require-auth).
    const requestedSlug = this.slug;
    if (!this.channelInfoRequest) {
      this.channelInfoRequestSlug = requestedSlug;
      this.channelInfoRequest = firstValueFrom(this.http.get<Channel>(`/api/channel/${requestedSlug}/info`))
        .then(info => {
          if (requestedSlug === this.slug) {
            this.channelInfo = info;
            this.channelInfoSlug = requestedSlug;
          }
        })
        .finally(() => { this.channelInfoRequest = undefined; });
    }
    return this.channelInfoRequest;
  }

  // Resolves once the feature flags are known, without issuing a second request
  // when the header already has one in flight.
  ensureChannelInfo(): Promise<void> {
    return this.channelInfo ? Promise.resolve() : this.updateChannelInfo();
  }

  // A missing features object means an older backend or a response cached before
  // the flags existed — treat it as "everything enabled" so the UI is never
  // stripped by an answer that simply does not mention the feature.
  isFeatureEnabled(feature: keyof ChannelFeatureFlags): boolean {
    return this.channelInfo?.features?.[feature] !== false;
  }

  get reactionsEnabled(): boolean { return this.isFeatureEnabled('reactions'); }
  get fileUploadsEnabled(): boolean { return this.isFeatureEnabled('fileUploads'); }
  get reportsEnabled(): boolean { return this.isFeatureEnabled('reports'); }
  get scheduledMessagesEnabled(): boolean { return this.isFeatureEnabled('scheduledMessages'); }

  editChannelInfo(name: string, description: string, logoUrl: string, contactUs: string, seo?: ChannelSeoSettings, publicListed?: boolean, countViews?: boolean): Observable<ResponseResult> {
    return this.http.post<ResponseResult>(`/api/channel/${this.slug}/admin/edit-channel-info`, { name, description, logoUrl, contactUs, ...seo, publicListed, countViews });
  }

  // The newest page of the feed, started by the route guard while it is still
  // waiting for /user-info and /info, so the messages no longer wait for the
  // channel view to mount before they are even requested. Handed out once.
  private firstPage?: { slug: string; limit: number; at: number; request: Promise<ChatResponse | null> };

  prefetchFirstPage(limit: number) {
    const request = firstValueFrom(this.getMessages(0, limit, 'desc')).catch(() => null);
    this.firstPage = { slug: this.slug, limit, at: Date.now(), request };
  }

  // Resolves to null when the prefetch failed; the caller then asks again and
  // handles that request's error itself. Older than a few seconds it is not
  // used: the feed would start from a page the live stream did not follow.
  takeFirstPage(limit: number): Promise<ChatResponse | null> | undefined {
    const page = this.firstPage;
    this.firstPage = undefined;
    // The prefetch never asks for deleted posts, so it cannot answer for the toggle.
    if (!page || this.showDeleted || this.tagFilter || page.slug !== this.slug || page.limit !== limit || Date.now() - page.at > 10_000) return undefined;
    return page.request;
  }

  /**
   * Staff toggle in the feed: deleted posts are left out for everyone unless
   * this is on, so a writer can still find and restore one. The server only
   * honours it for writers and above.
   */
  showDeleted = false;

  getMessages(offset: number, limit: number, direction: string): Observable<ChatResponse> {
    const params: Record<string, string> = {
      offset: offset.toString(),
      limit: limit.toString(),
      direction: direction
    };
    if (this.showDeleted) params['deleted'] = '1';
    if (this.tagFilter) params['tag'] = this.tagFilter;
    return this.http.get<ChatResponse>(`/api/channel/${this.slug}/messages`, { params });
  }

  setReact(messageId: number, react: string) {
    return firstValueFrom(this.http.post<ResponseResult>(`/api/channel/${this.slug}/reactions/set-reactions`, { messageId, emoji: react }));
  }

  /**
   * Drops everything cached for the previous channel. With `keepInfoFor`, the
   * channel info (or the request for it) is kept when it is already the
   * named channel's: AuthGuard starts /info while the route resolves, and
   * throwing that answer away here made the header fetch it a second time
   * and pushed every other first-paint request one round trip later.
   */
  clearCache(keepInfoFor?: string) {
    this.showDeleted = false;
    this.tagFilter = '';
    this.pinned = null;
    this.pinnedSeq++;
    this.tags.splice(0);
    this.tagDisplay = { hideAll: false, highlightUnread: false };
    this.tagSeen = null;
    this.tagsSlug = '';
    this.tagsRequest = undefined;
    this.emojis = null;
    this.emojisRequest = undefined;
    if (!keepInfoFor || this.channelInfoSlug !== keepInfoFor) this.channelInfo = undefined;
    if (!keepInfoFor || this.channelInfoRequestSlug !== keepInfoFor) this.channelInfoRequest = undefined;
  }

  async getEmojisList(reload: boolean = false): Promise<string[]> {
    if (this.emojis && !reload) return this.emojis;
    // Deduplicated: every message component asks for the list on first paint.
    // Same slug guard as updateChannelInfo — without it, a request for the
    // previous channel resolving after a switch would cache that channel's
    // reaction set under the new slug. clearCache also drops any in-flight
    // request on switch so a forced reload actually re-fetches.
    const requestedSlug = this.slug;
    this.emojisRequest ??= firstValueFrom(this.http.get<string[]>(`/api/channel/${requestedSlug}/emojis/list`))
      .then(list => {
        if (requestedSlug !== this.slug) return list;
        // Every rendered message captured the cached array once, so a reload
        // after the admin saved a new set updates that instance in place
        // instead of leaving the open pickers on the old list.
        if (this.emojis) {
          this.emojis.splice(0, this.emojis.length, ...list);
        } else {
          this.emojis = list;
        }
        return this.emojis;
      })
      .finally(() => { this.emojisRequest = undefined; });
    return this.emojisRequest;
  }

  getTags(reload: boolean = false): Promise<ChannelTag[]> {
    if (!reload && this.tagsSlug === this.slug) return Promise.resolve(this.tags);
    const requestedSlug = this.slug;
    this.tagsRequest ??= firstValueFrom(this.http.get<{ tags: ChannelTag[]; display?: TagDisplay }>(
      `/api/channel/${requestedSlug}/tags/list`, { params: { full: '1' } }))
      .then(res => {
        if (requestedSlug !== this.slug) return this.tags;
        this.tags.splice(0, this.tags.length, ...(res?.tags || []));
        this.tagDisplay = {
          hideAll: !!res?.display?.hideAll,
          highlightUnread: !!res?.display?.highlightUnread,
        };
        this.tagsSlug = requestedSlug;
        if (this.tagDisplay.highlightUnread) this.loadTagSeen();
        return this.tags;
      })
      .finally(() => { this.tagsRequest = undefined; });
    return this.tagsRequest;
  }

  tagById(id: string | undefined): ChannelTag | undefined {
    return id ? this.tags.find(t => t.id === id) : undefined;
  }

  private get tagSeenKey(): string {
    return `tagSeen:${this.slug}`;
  }

  /** Reads what this browser has seen; a first visit marks everything read. */
  private loadTagSeen() {
    let seen: TagSeen | null = null;
    try {
      const raw = JSON.parse(localStorage.getItem(this.tagSeenKey) || 'null');
      if (raw && typeof raw.b === 'number' && raw.t && typeof raw.t === 'object') seen = raw;
    } catch { /* a hand-edited value: start over */ }
    if (!seen) {
      seen = { b: Math.max(0, ...this.tags.map(t => t.lastId || 0)), t: {} };
      this.tagSeen = seen;
      this.saveTagSeen();
      return;
    }
    // Forget tags the channel no longer has.
    for (const id of Object.keys(seen.t)) {
      if (!this.tags.some(t => t.id === id)) delete seen.t[id];
    }
    this.tagSeen = seen;
  }

  private saveTagSeen() {
    if (!this.tagSeen) return;
    try { localStorage.setItem(this.tagSeenKey, JSON.stringify(this.tagSeen)); } catch { /* storage full or blocked */ }
  }

  /** Whether the bar marks this tag: it has a post this reader has not opened. */
  isTagUnread(tag: ChannelTag): boolean {
    if (!this.tagDisplay.highlightUnread || !this.tagSeen || !tag.lastId) return false;
    return tag.lastId > (this.tagSeen.t[tag.id] ?? this.tagSeen.b);
  }

  /** A live post: its tag's newest post moves up, which can mark the tag. */
  noteTaggedPost(tagId: string | undefined, id: number | undefined) {
    const tag = this.tagById(tagId);
    if (tag && id && id > (tag.lastId || 0)) tag.lastId = id;
  }

  /** The reader is looking at this tag's posts: all of them count as read. */
  markTagRead(tagId: string) {
    const tag = this.tagById(tagId);
    if (!this.tagSeen || !tag?.lastId) return;
    if ((this.tagSeen.t[tag.id] ?? this.tagSeen.b) >= tag.lastId) return;
    this.tagSeen.t[tag.id] = tag.lastId;
    this.saveTagSeen();
  }

  /** The reader reached the newest post of the full feed: every tag is read up to it. */
  markTagsReadUpTo(newestId: number) {
    if (!this.tagSeen || !newestId) return;
    let changed = false;
    for (const tag of this.tags) {
      if (!tag.lastId || tag.lastId > newestId) continue;
      if ((this.tagSeen.t[tag.id] ?? this.tagSeen.b) >= tag.lastId) continue;
      this.tagSeen.t[tag.id] = tag.lastId;
      changed = true;
    }
    if (changed) this.saveTagSeen();
  }

  /**
   * Reloads the pinned post. Later calls win: a pin-updated event can land
   * while an earlier request is still in flight, and its older answer must
   * not overwrite the newer one.
   */
  async loadPinned(): Promise<PinnedMessage | null> {
    const seq = ++this.pinnedSeq;
    const requestedSlug = this.slug;
    const res = await firstValueFrom(this.http.get<{ pinned: PinnedMessage | null }>(`/api/channel/${requestedSlug}/pinned`));
    if (seq === this.pinnedSeq && requestedSlug === this.slug) this.pinned = res?.pinned ?? null;
    return this.pinned;
  }

  /** Managers only (moderator and up): pins a post, or with `pinned` false takes its pin down. */
  async setPinned(id: number, pinned: boolean): Promise<void> {
    const seq = ++this.pinnedSeq;
    const res = await firstValueFrom(this.http.post<{ success: boolean; pinned: PinnedMessage | null }>(
      `/api/channel/${this.slug}/admin/pin-message`, { id, pinned }));
    if (seq === this.pinnedSeq) this.pinned = res?.pinned ?? null;
  }

  /**
   * Tells the server a signed-in reader got posts from the live stream, so
   * the channel's managers see them on the post's "who viewed" list. Best
   * effort: a failure costs a name on that list, never anything on screen.
   */
  markSeen(ids: number[]): void {
    if (!ids.length) return;
    this.http.post(`/api/channel/${this.slug}/messages/seen`, { ids }).subscribe({ error: () => {} });
  }

  reportMessage(messageId: number, reason: string): Promise<ResponseResult> {
    return firstValueFrom(this.http.post<ResponseResult>(`/api/channel/${this.slug}/messages/report`, { messageId, reason }));
  }

  /**
   * `lastEventId` is the id of the last stream entry the caller received. Only
   * the browser's own retry sends it as Last-Event-ID; an EventSource created
   * here starts at the tip, so the caller hands it over and the server resumes
   * from `?last_id=` whenever the header is absent.
   */
  sseListener(lastEventId: string = ''): EventSource {
    if (this.eventSource) {
      this.eventSource.close();
    }

    const url = `/api/channel/${this.slug}/events`;
    this.eventSource = new EventSource(lastEventId ? `${url}?last_id=${encodeURIComponent(lastEventId)}` : url);

    this.eventSource.onopen = () => {
      console.log('Connection opened');
    };

    this.eventSource.onerror = (error) => {
      console.error('EventSource failed:', error);
    };

    return this.eventSource;
  }

  sseClose() {
    if (this.eventSource) {
      this.eventSource.close();
    }
  }
}
