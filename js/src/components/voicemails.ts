/**
 * Voicemails Web Component - iOS-style visual voicemail UI
 */

import { parsePhoneNumber, type CountryCode, type PhoneNumber } from 'libphonenumber-js';
import { BaseComponent } from './base-component';
import { attachCopyButtons, renderCopyNumber } from './copy-number';
import { formatWhen } from '../utils/call-activity';
import {
  type VoicemailDisplayOptions,
  type VoicemailBehaviorOptions,
  type VoicemailListOptions,
  type VoicemailRowRenderer,
  type VoicemailsClasses,
  type CallLog,
  type TranscriptStatus,
  type Sentiment,
} from '../types';

/**
 * Magnitude at or above which a neutral score is read as "Mixed" rather than
 * "nobody expressed anything" — the two are indistinguishable by score alone.
 *
 * 0.5 sits well clear of what routine calls actually produce: across a sample
 * of real production transcripts, ordinary business calls topped out around
 * 0.35, so this cannot fire spuriously on them.
 */
const MIXED_MAGNITUDE = 0.5;

const TRANSCRIPT_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/></svg>`;

const MAIL_OPEN_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z"/><path d="m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10"/></svg>`;

/** Pages an `oldest` list reads before it stops; the newest pages come first. */
const MAX_PAGES = 10;

const DAY_MS = 86_400_000;

/** Local midnight `days` days ago. */
function daysAgo(days: number, now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
}

/**
 * Voicemail data structure from API
 */
interface Voicemail {
  id: string;
  from_name: string;
  from_number: string;
  created_at: string;
  duration_seconds: number;
  is_read: boolean;
  /** Null when the voicemail's content is withheld from this session. */
  audio_url: string | null;
  /** The mailbox: a user id or a shared voicemail box id */
  owner?: string;
  format?: string;
  transcription?: string;
  summary?: string;
  sentiment?: Sentiment | null;
  // ID of the call that produced this voicemail (or the expanded CallLog object).
  // Null/absent when the call could not be resolved.
  call?: string | CallLog | null;
}

/**
 * API response structure (URL-based pagination)
 */
interface VoicemailsResponse {
  object: 'list';
  url: string;
  next_page_url: string | null;
  previous_page_url: string | null;
  data: Voicemail[];
}

/**
 * Voicemails component displays user-specific voicemails with iOS-style UI
 */
export class VoicemailsComponent extends BaseComponent {
  /**
   * The mailbox listed: a user or shared voicemail box id, `null` for every
   * mailbox, `undefined` until the host says (nothing is read before then, so
   * a host about to pick a user never reads every mailbox first).
   */
  private mailbox: string | null | undefined = undefined;
  private isLoading: boolean = false;
  private isLoadingMore: boolean = false;
  private error: string | null = null;
  private voicemails: Voicemail[] = [];
  private nextPageUrl: string | null = null;

  // Expandable state
  private expandedId: string | null = null;

  // Confirmation modal state
  private showDeleteConfirm: boolean = false;
  private pendingDeleteId: string | null = null;

  // Audio playback state. The element is the component's, never in the
  // shadow DOM: a render rebuilds the markup, and a message playing must
  // survive it (opening a transcript, marking another message read, Undo).
  private audioElement: HTMLAudioElement | null = null;
  private playingId: string | null = null;
  private isPlaying: boolean = false;
  private currentTime: number = 0;
  private duration: number = 0;
  private progressInterval: number | null = null;

  // Transcript state
  private transcriptCache: Map<string, { status: TranscriptStatus; text: string | null }> =
    new Map();
  private loadingTranscript: Set<string> = new Set();
  /** The card variant: messages whose transcript is open under them. */
  private openTranscripts = new Set<string>();

  // Display options
  private displayOptions: Required<VoicemailDisplayOptions> = {
    showDuration: true,
    showTranscription: true,
    showCallbackButton: true,
    showDeleteButton: true,
    showProgressBar: true,
    showTimestamp: true,
    variant: 'plain',
    showMailbox: false,
    showMarkAsReadButton: false,
  };

  // Behavior options
  private behaviorOptions: Required<VoicemailBehaviorOptions> = {
    autoPlayOnExpand: true,
    confirmBeforeDelete: true,
    markAsReadOnPlay: true,
    allowSeeking: true,
    undoMarkAsReadMs: 6_000,
  };

  private listOptions: VoicemailListOptions = {};

  // Polling: a cheap count read, and the list again only when it changes.
  private pollMs: number | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastSignature: string | null = null;

  // Mark as read with Undo: still listed, with an Undo, until the timer fires.
  private justRead = new Map<string, ReturnType<typeof setTimeout>>();
  private markReadFailed = new Set<string>();

  // Mailbox names, for showMailbox: users (with extension) and shared boxes.
  private mailboxNames = new Map<string, string>();

  // Custom row renderer
  private customRowRenderer?: VoicemailRowRenderer;

  // Override classes type for component-specific classes
  protected override classes: VoicemailsClasses = {};

  // Callbacks
  private _onVoicemailSelect?: (event: { voicemailId: string }) => void;
  private _onVoicemailPlay?: (event: { voicemailId: string }) => void;
  private _onVoicemailPause?: (event: { voicemailId: string }) => void;
  private _onVoicemailDelete?: (event: { voicemailId: string }) => void;
  private _onCallBack?: (event: { phoneNumber: string }) => void;
  private _onDeleteRequest?: (voicemailId: string) => Promise<boolean>;

  protected initialize(): void {
    if (this.isInitialized) return;
    this.render();
    if (this.mailbox !== undefined) {
      this.loadData();
    }
    this.isInitialized = true;
    this.restartPolling();
  }

  /**
   * Clean up resources when component is destroyed
   */
  protected override cleanup(): void {
    this.stopAudio();
    this.hideConfirmModal();
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    for (const timer of this.justRead.values()) clearTimeout(timer);
    this.justRead.clear();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.isInitialized && !this.pollTimer) this.restartPolling();
  }

  /** The user a call back is placed from: the mailbox, when it is a user's. */
  private get callerUserId(): string | null {
    return this.mailbox?.startsWith('user_') ? this.mailbox : null;
  }

  // ============================================================================
  // Callback Setters
  // ============================================================================

  /**
   * Set callback for voicemail select events
   */
  setOnVoicemailSelect(callback: ((event: { voicemailId: string }) => void) | undefined): void {
    this._onVoicemailSelect = callback;
  }

  /**
   * Set callback for voicemail play events
   */
  setOnVoicemailPlay(callback: ((event: { voicemailId: string }) => void) | undefined): void {
    this._onVoicemailPlay = callback;
  }

  /**
   * Set callback for voicemail pause events
   */
  setOnVoicemailPause(callback: ((event: { voicemailId: string }) => void) | undefined): void {
    this._onVoicemailPause = callback;
  }

  /**
   * Set callback for voicemail delete events
   */
  setOnVoicemailDelete(callback: ((event: { voicemailId: string }) => void) | undefined): void {
    this._onVoicemailDelete = callback;
  }

  /**
   * Set callback for call back events
   */
  setOnCallBack(callback: ((event: { phoneNumber: string }) => void) | undefined): void {
    this._onCallBack = callback;
  }

  /**
   * Set custom delete confirmation handler
   */
  setOnDeleteRequest(callback: ((voicemailId: string) => Promise<boolean>) | undefined): void {
    this._onDeleteRequest = callback;
  }

  // ============================================================================
  // Display & Behavior Options
  // ============================================================================

  /**
   * Set display options (partial override)
   */
  setDisplayOptions(options: VoicemailDisplayOptions): void {
    const next = this.mergeIfChanged(this.displayOptions, options);
    if (!next) return;
    this.displayOptions = next;
    if (this.isInitialized) {
      this.render();
    }
  }

  /**
   * Set behavior options (partial override)
   */
  setBehaviorOptions(options: VoicemailBehaviorOptions): void {
    this.behaviorOptions = { ...this.behaviorOptions, ...options };
  }

  /**
   * Set custom row renderer for collapsed voicemail items
   */
  setCustomRowRenderer(renderer: VoicemailRowRenderer | undefined): void {
    this.customRowRenderer = renderer;
    if (this.isInitialized) {
      this.render();
    }
  }

  /**
   * Set custom CSS classes for styling integration
   */
  override setClasses(classes: VoicemailsClasses): void {
    const next = this.mergeIfChanged(this.classes, classes);
    if (!next) return;
    this.classes = next;
    if (this.isInitialized) {
      this.render();
    }
  }

  // ============================================================================
  // Data Loading
  // ============================================================================

  /** The list's query, as `GET /v1/voicemails` takes it. */
  private listQuery(): URLSearchParams {
    const oldestFirst = this.listOptions.order === 'oldest';
    const params = new URLSearchParams({ limit: oldestFirst ? '100' : '20' });
    if (this.mailbox) params.set('owner', this.mailbox);
    if (this.listOptions.unreadOnly) params.set('is_read', 'false');
    const since = this.windowStart(new Date());
    if (since) params.set('from_date', since.toISOString());
    return params;
  }

  private windowStart(now: Date): Date | null {
    const days = this.listOptions.receivedWithinDays;
    return days === undefined ? null : daysAgo(days, now);
  }

  /**
   * Load voicemails from API. `quiet` (a poll) keeps the list on screen while
   * it reads, instead of a spinner.
   */
  private async loadData(quiet = false): Promise<void> {
    if (!this.instance) {
      this.error = this.t('common.error');
      this.render();
      return;
    }

    if (this.mailbox === undefined) {
      this.error = this.t('voicemails.noUserId');
      this.render();
      return;
    }

    if (!quiet) {
      this._onLoaderStart?.({ elementTagName: 'dialstack-voicemails' });
      this.isLoading = true;
      this.error = null;
      this.voicemails = [];
      this.nextPageUrl = null;
      this.transcriptCache.clear();
      this.loadingTranscript.clear();
      this.render();
    }

    try {
      const [loaded] = await Promise.all([
        this.readList(),
        this.displayOptions.showMailbox && this.mailboxNames.size === 0
          ? this.loadMailboxNames()
          : Promise.resolve(),
      ]);
      // A message marked read moments ago keeps its row, and its Undo, until
      // the undo time is up, though the list no longer has it as unread.
      const kept = this.voicemails.filter(
        (vm) => this.justRead.has(vm.id) && !loaded.data.some((l) => l.id === vm.id)
      );
      let list = [...loaded.data, ...kept];
      if (this.listOptions.order === 'oldest') {
        list = list.sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at));
      }
      this.voicemails = list;
      this.nextPageUrl = loaded.nextPageUrl;
      if (this.expandedId && !list.some((vm) => vm.id === this.expandedId)) this.expandedId = null;
      this.error = null;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : this.t('voicemails.loading');
      this.error = errorMessage;
      this._onLoadError?.({ error: errorMessage, elementTagName: 'dialstack-voicemails' });
      this.voicemails = [];
      this.nextPageUrl = null;
    } finally {
      this.isLoading = false;
      this.render();
    }
  }

  /**
   * One page, or with `order: 'oldest'` every page (up to MAX_PAGES): the API
   * lists newest first, and the oldest are the ones shown first.
   */
  private async readList(): Promise<{ data: Voicemail[]; nextPageUrl: string | null }> {
    let url: string | null = `/v1/voicemails?${this.listQuery()}`;
    if (this.listOptions.order !== 'oldest') {
      const page = await this.fetchComponentData<VoicemailsResponse>(url);
      return { data: page.data || [], nextPageUrl: page.next_page_url };
    }
    const data: Voicemail[] = [];
    for (let i = 0; i < MAX_PAGES && url; i++) {
      const page: VoicemailsResponse = await this.fetchComponentData<VoicemailsResponse>(url);
      data.push(...(page.data || []));
      url = page.next_page_url;
    }
    return { data, nextPageUrl: null };
  }

  /** Users (with their extension) and shared boxes; a failure leaves names out. */
  private async loadMailboxNames(): Promise<void> {
    if (!this.instance) return;
    const [users, boxes] = await Promise.all([
      this.instance.users.list({ expand: ['extensions'] }).catch(() => []),
      this.instance.sharedVoicemailBoxes.list().catch(() => []),
    ]);
    for (const u of users) {
      const ext = (u as { extensions?: { data?: Array<{ number?: string }> } }).extensions
        ?.data?.[0]?.number;
      this.mailboxNames.set(u.id, ext ? `${u.name ?? ''} (${ext})` : (u.name ?? ''));
    }
    for (const b of boxes) {
      this.mailboxNames.set(
        b.id,
        b.extension_number ? `${b.name} (${b.extension_number})` : b.name
      );
    }
  }

  // ============================================================================
  // Polling
  // ============================================================================

  private restartPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = this.pollMs ? setInterval(() => void this.poll(), this.pollMs) : null;
  }

  /**
   * Reads the count of what the list shows, and the list again only when it
   * changed. A message playing is never cut off: the list waits for it.
   */
  private async poll(): Promise<void> {
    if (!this.instance || this.mailbox === undefined || this.isLoading || this.isPlaying) return;
    const now = new Date();
    // The summary needs a window of at most 90 days.
    const from = this.windowStart(now) ?? new Date(now.getTime() - 90 * DAY_MS);
    try {
      const summary = await this.instance.voicemails.summary({
        owner: this.mailbox ?? undefined,
        is_read: this.listOptions.unreadOnly ? false : undefined,
        from_date: from.toISOString(),
        to_date: now.toISOString(),
      });
      const signature = JSON.stringify([summary.total, summary.breakdown]);
      if (signature === this.lastSignature && !this.error) return;
      await this.loadData(true);
      if (!this.error) this.lastSignature = signature;
    } catch {
      // A failed count read is tried again on the next poll.
    }
  }

  /**
   * How often to check for new messages, in milliseconds; `null` turns it off.
   */
  setPollInterval(ms: number | null): void {
    this.pollMs = ms;
    if (this.isInitialized) this.restartPolling();
  }

  /** Read the list again now. */
  refresh(): void {
    if (this.isInitialized && this.mailbox !== undefined) void this.loadData(true);
  }

  /**
   * Load more voicemails using URL
   */
  private async loadMore(): Promise<void> {
    if (!this.instance || !this.nextPageUrl || this.isLoadingMore) {
      return;
    }

    this.isLoadingMore = true;
    this.updateLoadMoreState();

    try {
      const data = await this.fetchComponentData<VoicemailsResponse>(this.nextPageUrl);

      // Append new results to existing list
      this.voicemails = [...this.voicemails, ...(data.data || [])];
      this.nextPageUrl = data.next_page_url;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : this.t('voicemails.loading');
      this._onLoadError?.({ error: errorMessage, elementTagName: 'dialstack-voicemails' });
    } finally {
      this.isLoadingMore = false;
      this.render();
    }
  }

  /**
   * Update load more button state without full re-render
   */
  private updateLoadMoreState(): void {
    if (!this.shadowRoot) return;

    const loadMoreBtn = this.shadowRoot.getElementById('load-more-btn') as HTMLButtonElement;
    if (loadMoreBtn) {
      loadMoreBtn.disabled = this.isLoadingMore;
      loadMoreBtn.textContent = this.isLoadingMore
        ? this.t('common.loading')
        : this.t('common.loadMore');
    }
  }

  // ============================================================================
  // Expand/Collapse
  // ============================================================================

  /**
   * Toggle expand/collapse for a voicemail
   */
  private toggleExpand(voicemailId: string): void {
    if (!this.shadowRoot) return;

    if (this.expandedId === voicemailId) {
      // Collapse current item
      this.stopAudio();
      this.expandedId = null;
      this.render();
    } else {
      // Stop any playing audio from previously expanded item
      if (this.expandedId) {
        this.stopAudio();
      }

      // Expand new item
      this.expandedId = voicemailId;
      this.render();

      // Fire callback
      this._onVoicemailSelect?.({ voicemailId });

      // Auto-play if enabled
      if (this.behaviorOptions.autoPlayOnExpand) {
        this.togglePlayPause(voicemailId);
      }

      // Fetch transcript if not cached
      if (!this.transcriptCache.has(voicemailId)) {
        this.fetchTranscript(voicemailId);
      }
    }
  }

  /**
   * Fetch transcript for a voicemail
   */
  private async fetchTranscript(voicemailId: string): Promise<void> {
    if (!this.instance || this.mailbox === undefined || this.loadingTranscript.has(voicemailId))
      return;
    // A withheld voicemail's transcript is withheld too: asking only gets a 403.
    if (!this.voicemails.find((v) => v.id === voicemailId)?.audio_url) return;

    this.loadingTranscript.add(voicemailId);
    this.updateTranscriptUI();

    try {
      const transcript = await this.instance.voicemails.retrieveTranscript(voicemailId);
      this.transcriptCache.set(voicemailId, { status: transcript.status, text: transcript.text });
    } catch {
      this.transcriptCache.set(voicemailId, { status: 'failed', text: null });
    } finally {
      this.loadingTranscript.delete(voicemailId);
      this.updateTranscriptUI();
    }
  }

  /**
   * Update transcript UI without full re-render
   */
  private updateTranscriptUI(): void {
    if (!this.shadowRoot) return;
    for (const section of this.shadowRoot.querySelectorAll<HTMLElement>('[data-transcript-for]')) {
      section.innerHTML = this.renderTranscriptContent(
        section.dataset.transcriptFor ?? '',
        section.hasAttribute('data-compact')
      );
    }
  }

  /** The card variant's transcript toggle. */
  private toggleTranscript(voicemailId: string): void {
    if (this.openTranscripts.has(voicemailId)) {
      this.openTranscripts.delete(voicemailId);
    } else {
      this.openTranscripts.add(voicemailId);
      if (!this.transcriptCache.has(voicemailId)) void this.fetchTranscript(voicemailId);
    }
    this.render();
  }

  /**
   * Render transcript content based on loading/cache state
   */
  private renderTranscriptContent(voicemailId: string, compact = false): string {
    if (this.loadingTranscript.has(voicemailId)) {
      return `
        <div class="transcript-loading" part="transcript-loading">
          <span class="spinner-small" aria-hidden="true">${this.getIcon('spinner')}</span>
          ${this.t('voicemails.transcriptLoading')}
        </div>
      `;
    }

    const cached = this.transcriptCache.get(voicemailId);
    if (!cached) {
      return '';
    }

    if (cached.status === 'completed' && cached.text) {
      // Under a card row the text stands alone: the toggle already says what it is.
      if (compact) {
        return `<div class="transcript-text" part="transcript-text">${this.escapeHtml(cached.text)}</div>`;
      }
      return `
        <div class="transcript-header" part="transcript-header">
          ${this.getIcon('document')}
          ${this.t('voicemails.transcript')}
        </div>
        <div class="transcript-text" part="transcript-text">${this.escapeHtml(cached.text)}</div>
      `;
    }

    if (cached.status === 'pending' || cached.status === 'processing') {
      return `
        <div class="transcript-pending" part="transcript-pending">
          ${this.t('voicemails.transcriptLoading')}
        </div>
      `;
    }

    // Failed or no text
    return `
      <div class="transcript-unavailable" part="transcript-unavailable">
        ${this.t('voicemails.transcriptNotAvailable')}
      </div>
    `;
  }

  // ============================================================================
  // Audio Playback
  // ============================================================================

  /**
   * Stop current audio playback
   */
  private stopAudio(): void {
    if (this.audioElement) {
      this.audioElement.pause();
      this.audioElement.currentTime = 0;
      this.audioElement = null;
    }
    this.playingId = null;
    if (this.progressInterval) {
      clearInterval(this.progressInterval);
      this.progressInterval = null;
    }
    this.isPlaying = false;
    this.currentTime = 0;
    this.duration = 0;
  }

  /**
   * Toggle play/pause
   */
  private togglePlayPause(voicemailId: string): void {
    const vm = this.voicemails.find((v) => v.id === voicemailId);
    if (!vm?.audio_url) return;

    let audio = this.playingId === voicemailId ? this.audioElement : null;
    if (!audio) {
      audio = new Audio(vm.audio_url);
      audio.preload = 'auto';
    }

    if (this.isPlaying && this.audioElement === audio) {
      audio.pause();
      this.isPlaying = false;
      this._onVoicemailPause?.({ voicemailId });
      if (this.progressInterval) {
        clearInterval(this.progressInterval);
        this.progressInterval = null;
      }
    } else {
      // Stop any other playing audio
      if (this.audioElement && this.audioElement !== audio) {
        this.audioElement.pause();
        this.audioElement.currentTime = 0;
      }

      this.audioElement = audio;
      this.playingId = voicemailId;
      void audio.play()?.catch(() => {});
      this.isPlaying = true;
      this._onVoicemailPlay?.({ voicemailId });
      if (this.behaviorOptions.markAsReadOnPlay) {
        this.markAsRead(voicemailId);
      }

      // Start progress tracking
      this.progressInterval = window.setInterval(() => {
        this.currentTime = audio.currentTime;
        this.duration = audio.duration || 0;
        this.updateProgressUI();
      }, 100);

      // Handle audio end
      audio.onended = () => {
        this.isPlaying = false;
        this.currentTime = 0;
        if (this.progressInterval) {
          clearInterval(this.progressInterval);
          this.progressInterval = null;
        }
        this.updateProgressUI();
      };
    }
    this.updatePlayButtonUI();
  }

  /**
   * Update progress bar UI without full re-render
   */
  private updateProgressUI(): void {
    // The playing message's controls, wherever they are: the open message in
    // the list, or its row in the card.
    const player = this.playingId
      ? this.shadowRoot?.querySelector<HTMLElement>(`[data-player="${this.playingId}"]`)
      : null;
    if (!player) return;

    const progressFill = player.querySelector<HTMLElement>('.progress-fill');
    const progressHandle = player.querySelector<HTMLElement>('.progress-handle');
    const timeCurrent = player.querySelector('.time-current');
    const timeRemaining = player.querySelector('.time-remaining');

    if (this.duration > 0) {
      const percent = (this.currentTime / this.duration) * 100;
      if (progressFill) progressFill.style.width = `${percent}%`;
      if (progressHandle) progressHandle.style.left = `${percent}%`;
    }

    if (timeCurrent) {
      timeCurrent.textContent = this.formatTime(this.currentTime);
    }

    if (timeRemaining) {
      const remaining = this.duration - this.currentTime;
      timeRemaining.textContent = `-${this.formatTime(remaining)}`;
    }
  }

  /** Every play button shows play or pause for its own message. */
  private updatePlayButtonUI(): void {
    for (const btn of this.shadowRoot?.querySelectorAll<HTMLElement>('[data-action="play"]') ??
      []) {
      const playing = this.isPlaying && this.playingId === btn.dataset.id;
      btn.innerHTML = playing ? this.getIcon('pause') : this.getIcon('play');
      const label = this.t(playing ? 'common.pause' : 'common.play');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  }

  /** The fraction of a progress bar under the pointer. */
  private barFraction(bar: HTMLElement, clientX: number): number {
    const rect = bar.getBoundingClientRect();
    return rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
  }

  /**
   * A click on a message's progress bar seeks it, starting it first when it
   * is not the one playing.
   */
  private handleSeek(event: MouseEvent, row: HTMLElement): void {
    const id = row.closest<HTMLElement>('[data-player]')?.dataset.player;
    const bar = row.querySelector<HTMLElement>('.progress-bar');
    if (!id || !bar) return;
    const fraction = this.barFraction(bar, event.clientX);
    if (this.playingId !== id) this.togglePlayPause(id);
    const audio = this.audioElement;
    if (!audio) return;
    const apply = () => {
      if (!Number.isFinite(audio.duration)) return;
      audio.currentTime = fraction * audio.duration;
      this.currentTime = audio.currentTime;
      this.updateProgressUI();
    };
    if (Number.isFinite(audio.duration)) apply();
    else audio.addEventListener('loadedmetadata', apply, { once: true });
  }

  /**
   * Start dragging the progress handle
   */
  private startDrag(handle: HTMLElement): void {
    const bar = handle.closest<HTMLElement>('.progress-bar');
    const audio = this.audioElement;
    if (!audio || !bar) return;

    const onMouseMove = (e: MouseEvent) => {
      if (!Number.isFinite(audio.duration)) return;
      audio.currentTime = this.barFraction(bar, e.clientX) * audio.duration;
      this.currentTime = audio.currentTime;
      this.updateProgressUI();
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }

  // ============================================================================
  // Actions
  // ============================================================================

  /**
   * Request deletion of a voicemail (handles confirmation)
   */
  private async requestDelete(voicemailId: string): Promise<void> {
    // Use custom handler if provided
    if (this._onDeleteRequest) {
      const shouldDelete = await this._onDeleteRequest(voicemailId);
      if (shouldDelete) {
        await this.deleteVoicemail(voicemailId);
      }
      return;
    }

    // Use built-in confirmation if enabled
    if (this.behaviorOptions.confirmBeforeDelete) {
      this.showConfirmModal(voicemailId);
      return;
    }

    await this.deleteVoicemail(voicemailId);
  }

  /**
   * Show the custom confirmation modal
   */
  private showConfirmModal(voicemailId: string): void {
    this.pendingDeleteId = voicemailId;
    this.showDeleteConfirm = true;
    this.updateConfirmModalVisibility();
  }

  /**
   * Hide the confirmation modal
   */
  private hideConfirmModal(): void {
    this.showDeleteConfirm = false;
    this.pendingDeleteId = null;
    this.updateConfirmModalVisibility();
  }

  /**
   * Update modal visibility without full re-render
   */
  private updateConfirmModalVisibility(): void {
    if (!this.shadowRoot) return;

    const modal = this.shadowRoot.querySelector('.confirm-modal-overlay') as HTMLElement;
    if (modal) {
      modal.classList.toggle('visible', this.showDeleteConfirm);
      modal.setAttribute('aria-hidden', (!this.showDeleteConfirm).toString());
    }
  }

  /**
   * Handle confirm button click in modal
   */
  private async handleConfirmDelete(): Promise<void> {
    if (this.pendingDeleteId) {
      await this.deleteVoicemail(this.pendingDeleteId);
    }
    this.hideConfirmModal();
  }

  /**
   * Delete voicemail (actual deletion)
   */
  private async deleteVoicemail(voicemailId: string): Promise<void> {
    if (!this.instance || this.mailbox === undefined) return;

    try {
      await this.instance.voicemails.delete(voicemailId);

      // Fire callback
      this._onVoicemailDelete?.({ voicemailId });

      // Remove from local state
      this.voicemails = this.voicemails.filter((vm) => vm.id !== voicemailId);
      this.expandedId = null;
      this.stopAudio();
      this.render();
    } catch (err) {
      console.error('Failed to delete voicemail:', err);
    }
  }

  /**
   * Initiate a call to a phone number
   */
  private async initiateCall(phoneNumber: string): Promise<void> {
    const userId = this.callerUserId;
    if (!this.instance || !userId) return;

    try {
      await this.instance.calls.create({ userId, dialString: phoneNumber });
      // Fire callback after successful initiation
      this._onCallBack?.({ phoneNumber });
    } catch (err) {
      console.error('Failed to initiate call:', err);
    }
  }

  /**
   * Mark voicemail as read
   */
  private async markAsRead(voicemailId: string): Promise<void> {
    if (!this.instance || this.mailbox === undefined) return;

    const voicemail = this.voicemails.find((vm) => vm.id === voicemailId);
    if (!voicemail || voicemail.is_read) return;

    voicemail.is_read = true;

    // Update DOM without re-render
    if (this.shadowRoot) {
      const row = this.shadowRoot.querySelector(`[data-id="${voicemailId}"]`);
      if (row) {
        const dot = row.querySelector('.unread-dot');
        if (dot) dot.classList.add('hidden');
        const name = row.querySelector('.caller-name');
        if (name) name.classList.remove('unread');
      }
    }

    try {
      await this.instance.voicemails.markAsRead(voicemailId);
    } catch (err) {
      console.error('Failed to mark voicemail as read:', err);
    }
  }

  /**
   * The Mark as read button: read at once, with an Undo for undoMarkAsReadMs.
   * In an unread-only list the message leaves when the undo time is up.
   */
  private async markReadWithUndo(voicemailId: string): Promise<void> {
    if (!this.instance) return;
    const voicemail = this.voicemails.find((vm) => vm.id === voicemailId);
    if (!voicemail) return;
    this.markReadFailed.delete(voicemailId);
    // Its controls are about to give way to the Undo row.
    if (this.playingId === voicemailId) this.stopAudio();
    if (this.expandedId === voicemailId) this.expandedId = null;
    try {
      await this.instance.voicemails.markAsRead(voicemailId);
    } catch {
      this.markReadFailed.add(voicemailId);
      this.render();
      return;
    }
    voicemail.is_read = true;
    this.justRead.set(
      voicemailId,
      setTimeout(() => {
        this.justRead.delete(voicemailId);
        if (this.listOptions.unreadOnly) {
          this.voicemails = this.voicemails.filter((vm) => vm.id !== voicemailId);
        }
        this.render();
      }, this.behaviorOptions.undoMarkAsReadMs)
    );
    this.render();
  }

  private async undoMarkRead(voicemailId: string): Promise<void> {
    if (!this.instance) return;
    const timer = this.justRead.get(voicemailId);
    if (timer) clearTimeout(timer);
    this.justRead.delete(voicemailId);
    const voicemail = this.voicemails.find((vm) => vm.id === voicemailId);
    try {
      await this.instance.voicemails.markAsUnread(voicemailId);
      if (voicemail) voicemail.is_read = false;
    } catch {
      // Stays read; the next read shows it as it is.
      if (this.listOptions.unreadOnly) {
        this.voicemails = this.voicemails.filter((vm) => vm.id !== voicemailId);
      }
    }
    this.render();
  }

  // ============================================================================
  // Formatting Helpers
  // ============================================================================

  /**
   * Format time in seconds to "M:SS" format
   */
  private formatTime(seconds: number): string {
    if (!seconds || isNaN(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  /**
   * Format timestamp in short format
   */
  private formatDateShort(timestamp: string): string {
    try {
      const date = new Date(timestamp);
      const dateLocale = this.formatting.dateLocale || 'en-US';

      return date.toLocaleDateString(dateLocale, {
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return timestamp;
    }
  }

  /**
   * Format timestamp in long format
   */
  private formatDateLong(timestamp: string): string {
    try {
      const date = new Date(timestamp);
      const dateLocale = this.formatting.dateLocale || 'en-US';
      const use24Hour = this.formatting.use24HourTime ?? false;
      const showTimezone = this.formatting.showTimezone ?? true;

      const options: Intl.DateTimeFormatOptions = {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: !use24Hour,
      };

      if (showTimezone) {
        options.timeZoneName = 'short';
      }

      return date.toLocaleString(dateLocale, options);
    } catch {
      return timestamp;
    }
  }

  /**
   * Format phone number for display
   */
  private formatPhoneNumber(phone: string): string {
    if (!phone) return '';

    try {
      const defaultCountry = (this.formatting.defaultCountry || 'US') as CountryCode;
      const parsed: PhoneNumber | undefined = parsePhoneNumber(phone, defaultCountry);
      if (parsed) {
        return parsed.formatNational();
      }
    } catch {
      // If parsing fails, return original
    }

    return phone;
  }

  /**
   * Get icon SVG by name
   */
  private getIcon(name: keyof typeof this.icons): string {
    return this.icons[name];
  }

  // ============================================================================
  // Rendering
  // ============================================================================

  /**
   * Render the component
   */
  protected render(): void {
    if (!this.shadowRoot) return;

    const styles = this.applyAppearanceStyles();

    this.shadowRoot.innerHTML = `
      <style>
        ${styles}

        :host {
          display: block;
        }

        .container {
          background: var(--ds-color-background);
          color: var(--ds-color-text);
          font-size: var(--ds-font-size-base);
          line-height: var(--ds-line-height);
        }

        .loading,
        .error,
        .empty {
          padding: var(--ds-spacing-xl);
          text-align: center;
          background: var(--ds-color-surface-subtle);
          border-radius: var(--ds-border-radius);
        }

        .error {
          background: color-mix(in srgb, var(--ds-color-danger) 10%, transparent);
          color: var(--ds-color-danger);
        }

        .spinner {
          display: inline-block;
          width: var(--ds-spinner-size);
          height: var(--ds-spinner-size);
          color: var(--ds-color-primary);
          animation: spin 0.8s linear infinite;
        }

        .spinner svg {
          width: 100%;
          height: 100%;
        }

        @keyframes spin {
          to { transform: rotate(360deg); }
        }

        /* Card variant: a framed list with a header, for a dashboard */
        .container.card {
          border: 1px solid var(--ds-color-border);
          border-radius: var(--ds-border-radius-large);
          padding: var(--ds-layout-spacing-lg);
        }
        .card-header { margin-bottom: var(--ds-layout-spacing-md); }
        .card-title { margin: 0; font-size: var(--ds-font-size-large); font-weight: var(--ds-font-weight-bold); }
        .card-description { margin: 2px 0 0; color: var(--ds-color-text-secondary); font-size: var(--ds-font-size-small); }
        .container.card .loading,
        .container.card .empty { background: none; padding: var(--ds-spacing-md) 0; text-align: left; color: var(--ds-color-text-secondary); }

        .mailbox {
          font-size: var(--ds-font-size-small);
          color: var(--ds-color-text-secondary);
          grid-column: 1 / -1;
          grid-row: 3;
        }
        /* With a mailbox line, the summary goes under it. */
        .row-content.has-mailbox .summary-preview { grid-row: 4; }
        .row-end { display: inline-flex; align-items: center; gap: var(--ds-spacing-xs); }
        .mark-read-btn {
          background: none; border: 0; padding: 4px;
          border-radius: var(--ds-border-radius);
          color: var(--ds-color-text-secondary); cursor: pointer; display: inline-flex;
        }
        .mark-read-btn:hover { color: var(--ds-color-text); background: var(--ds-color-surface-subtle); }
        .mark-read-btn svg { width: 16px; height: 16px; }
        .voicemail-item.read-undo {
          display: flex; align-items: center; gap: var(--ds-spacing-sm);
          padding: var(--ds-spacing-md);
          color: var(--ds-color-text-secondary); font-size: var(--ds-font-size-small);
        }
        .undo-btn {
          background: none; border: 0; padding: 0; font: inherit;
          color: var(--ds-color-primary); cursor: pointer;
        }
        .undo-btn:hover { text-decoration: underline; }
        .mark-read-failed {
          margin: 0 var(--ds-spacing-md) var(--ds-spacing-sm);
          color: var(--ds-color-danger); font-size: var(--ds-font-size-small);
        }

        /* Card variant rows: everything at a glance, a player on the row */
        .voicemail-item.card-row {
          display: flex; flex-direction: column; gap: 4px;
          padding: var(--ds-spacing-md) 0;
          border-top: 1px solid var(--ds-color-border-subtle);
          cursor: default;
        }
        .voicemail-item.card-row:first-child { border-top: 0; padding-top: 0; }
        .voicemail-item.card-row:hover,
        .voicemail-item.card-row:focus-within { background: none; }
        .card-row-transcript .transcript-text { font-style: normal; margin: 0; padding: 0; }
        .card-row-transcript .transcript-loading,
        .card-row-transcript .transcript-pending,
        .card-row-transcript .transcript-unavailable { padding: 0; color: var(--ds-color-text-secondary); }
        .card-row-top { display: flex; justify-content: space-between; align-items: baseline; gap: var(--ds-spacing-sm); }
        .card-row .caller-name { font-weight: var(--ds-font-weight-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .card-row .caller-name.unknown { color: var(--ds-color-text-secondary); }
        .card-row .timestamp { font-size: var(--ds-font-size-small); color: var(--ds-color-text-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
        .card-row-number { display: flex; align-items: center; gap: 2px; }
        .card-row-meta { margin: 0; font-size: var(--ds-font-size-small); color: var(--ds-color-text-secondary); }
        .card-row-summary { margin: 0; }
        .card-row-controls { display: flex; align-items: center; gap: var(--ds-spacing-sm); }
        .card-row-controls .play-btn { width: 32px; height: 32px; }
        .card-row-controls .play-btn svg { width: 16px; height: 16px; }
        .card-row-controls .progress-row { flex: 1; min-width: 0; margin: 0; cursor: pointer; }
        .card-row-controls .progress-row.no-seek { cursor: default; }
        .card-row-controls .progress-bar { position: relative; }
        .card-row-controls .progress-bar::before { content: ''; position: absolute; inset: -8px 0; }
        .card-row-controls .time-remaining { min-width: 3.25em; text-align: right; font-variant-numeric: tabular-nums; font-size: var(--ds-font-size-small); color: var(--ds-color-text-secondary); }
        .card-row-transcript {
          background: var(--ds-color-surface-subtle); border-radius: var(--ds-border-radius);
          padding: var(--ds-spacing-sm); max-height: 12rem; overflow-y: auto; white-space: pre-wrap;
        }
        .icon-button {
          background: none; border: 0; padding: 4px; border-radius: var(--ds-border-radius);
          color: var(--ds-color-text-secondary); cursor: pointer; display: inline-flex;
        }
        .icon-button:hover { color: var(--ds-color-text); background: var(--ds-color-surface-subtle); }
        .icon-button svg { width: 16px; height: 16px; }
        .icon-button.copy svg { width: 14px; height: 14px; }
        .num { font-variant-numeric: tabular-nums; }

        /* No-seek progress bar */
        .progress-row.no-seek .progress-bar {
          cursor: default;
        }

        /* Voicemail List */
        .voicemail-list {
          display: flex;
          flex-direction: column;
        }

        /* Voicemail Item Container */
        .voicemail-item {
          border-bottom: 1px solid var(--ds-color-border);
          cursor: pointer;
        }

        .voicemail-item.expanded {
          cursor: default;
        }

        .voicemail-item:last-child {
          border-bottom: none;
        }

        .voicemail-item:hover {
          background: var(--ds-color-surface-subtle);
        }

        /* Collapsed Row - hidden when expanded */
        .voicemail-row {
          display: grid;
          grid-template-columns: auto 1fr auto;
          align-items: center;
          padding: var(--ds-spacing-md) var(--ds-spacing-lg);
        }

        .voicemail-item.expanded .voicemail-row {
          display: none;
        }

        /* Unread dot */
        .unread-dot {
          width: var(--ds-unread-indicator-size);
          height: var(--ds-unread-indicator-size);
          border-radius: var(--ds-border-radius-round);
          background: var(--ds-color-primary);
          margin-right: var(--ds-spacing-md);
          flex-shrink: 0;
        }

        .unread-dot.hidden {
          visibility: hidden;
        }

        /* Row content - collapsed */
        .row-content {
          display: grid;
          grid-template-columns: 1fr auto;
          gap: var(--ds-spacing-xs) var(--ds-spacing-lg);
        }

        .caller-name {
          font-size: var(--ds-font-size-large);
          font-weight: var(--ds-font-weight-normal);
          color: var(--ds-color-text);
          grid-column: 1;
          grid-row: 1;
        }

        .caller-name.unread {
          font-weight: var(--ds-font-weight-bold);
        }

        .phone-number-collapsed {
          font-size: var(--ds-font-size-base);
          color: var(--ds-color-text-secondary);
          grid-column: 1;
          grid-row: 2;
        }

        .timestamp {
          font-size: var(--ds-font-size-base);
          color: var(--ds-color-text-secondary);
          grid-column: 2;
          grid-row: 1;
          text-align: right;
        }

        .duration {
          font-size: var(--ds-font-size-small);
          color: var(--ds-color-text-secondary);
          grid-column: 2;
          grid-row: 2;
          text-align: right;
        }

        /* Chevron */
        .chevron {
          display: flex;
          align-items: center;
          justify-content: center;
          width: var(--ds-icon-size-small);
          height: var(--ds-icon-size-small);
          color: var(--ds-color-text-secondary);
          margin-left: var(--ds-spacing-sm);
          transition: transform var(--ds-transition-duration) ease;
        }

        .chevron svg {
          width: 100%;
          height: 100%;
        }

        .voicemail-item.expanded .chevron {
          transform: rotate(90deg);
        }

        /* Expanded detail section - replaces collapsed row */
        .voicemail-detail {
          padding: var(--ds-spacing-lg);
        }

        /* Detail rows */
        .detail-caller {
          font-size: var(--ds-font-size-xlarge);
          font-weight: var(--ds-font-weight-bold);
          color: var(--ds-color-text);
          margin-bottom: var(--ds-spacing-xs);
        }

        .detail-phone {
          font-size: var(--ds-font-size-base);
          color: var(--ds-color-text-secondary);
          margin-bottom: var(--ds-spacing-xs);
        }

        .detail-date {
          font-size: var(--ds-font-size-base);
          color: var(--ds-color-text-secondary);
          margin-bottom: var(--ds-spacing-lg);
        }

        /* Progress bar row */
        .progress-row {
          display: flex;
          align-items: center;
          gap: var(--ds-spacing-sm);
          margin-bottom: var(--ds-spacing-md);
        }

        .progress-bar {
          flex: 1;
          height: var(--ds-player-progress-height);
          background: var(--ds-color-border);
          border-radius: var(--ds-border-radius-small);
          cursor: pointer;
          position: relative;
        }

        .progress-fill {
          height: 100%;
          background: var(--ds-color-primary);
          border-radius: var(--ds-border-radius-small);
          width: 0%;
        }

        .progress-handle {
          position: absolute;
          top: 50%;
          transform: translate(-50%, -50%);
          width: var(--ds-player-progress-handle-size);
          height: var(--ds-player-progress-handle-size);
          background: var(--ds-color-primary);
          border-radius: var(--ds-border-radius-round);
          cursor: grab;
          box-shadow: 0 1px 3px var(--ds-color-border);
        }

        .progress-handle:active {
          cursor: grabbing;
        }

        .time-current,
        .time-remaining {
          font-size: var(--ds-font-size-small);
          color: var(--ds-color-text-secondary);
          min-width: var(--ds-time-display-width);
        }

        .time-current {
          text-align: right;
        }

        .time-remaining {
          text-align: left;
        }

        /* Controls row */
        .controls-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: var(--ds-spacing-lg);
        }

        .play-btn {
          width: var(--ds-player-button-size);
          height: var(--ds-player-button-size);
          border-radius: var(--ds-border-radius-round);
          border: none;
          background: var(--ds-color-primary);
          color: var(--ds-color-primary-text);
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          transition: opacity var(--ds-transition-duration);
        }

        .play-btn svg {
          width: var(--ds-icon-size);
          height: var(--ds-icon-size);
        }

        .play-btn:hover {
          opacity: 0.85;
        }

        /* Action buttons */
        .action-buttons {
          display: flex;
          gap: var(--ds-spacing-sm);
        }

        .action-btn {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: var(--ds-spacing-xs);
          padding: var(--ds-spacing-sm) var(--ds-spacing-md);
          border-radius: var(--ds-border-radius);
          border: none;
          font-size: var(--ds-font-size-base);
          font-weight: var(--ds-font-weight-medium);
          cursor: pointer;
          transition: opacity var(--ds-transition-duration);
        }

        .action-btn:hover {
          opacity: 0.85;
        }

        .action-btn svg {
          width: var(--ds-icon-size-small);
          height: var(--ds-icon-size-small);
        }

        .action-btn.call {
          background: var(--ds-color-primary);
          color: var(--ds-color-primary-text);
        }

        .action-btn.mark-read {
          background: var(--ds-color-surface-subtle);
          color: var(--ds-color-text);
        }
        .action-btn.mark-read svg { width: 16px; height: 16px; }

        .action-btn.delete {
          background: var(--ds-color-danger);
          color: white;
        }

        /* Summary preview in collapsed row */
        .summary-preview {
          font-size: var(--ds-font-size-small);
          color: var(--ds-color-text-secondary);
          grid-column: 1 / -1;
          grid-row: 3;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 100%;
        }

        /* Sentiment badge, shown beside the summary header. Neutral is not
           rendered: it is the overwhelmingly common result, so a badge on every
           voicemail would be noise rather than signal. */
        .sentiment-badge {
          display: inline-flex;
          align-items: center;
          margin-left: auto;
          padding: 0 var(--ds-spacing-xs);
          border-radius: var(--ds-border-radius);
          font-size: var(--ds-font-size-small);
          font-weight: var(--ds-font-weight-bold);
          text-transform: uppercase;
          letter-spacing: 0.05em;
          line-height: 1.6;
        }

        .sentiment-badge.positive {
          background: var(--ds-color-success-subtle, var(--ds-color-surface-subtle));
          color: var(--ds-color-success, var(--ds-color-text));
        }

        .sentiment-badge.negative {
          background: var(--ds-color-danger-subtle, var(--ds-color-surface-subtle));
          color: var(--ds-color-danger, var(--ds-color-text));
        }

        .sentiment-badge.mixed {
          background: var(--ds-color-surface-subtle);
          color: var(--ds-color-text-secondary);
        }

        /* Transcription container - unified box for summary + transcript */
        .transcription-container {
          background: var(--ds-color-surface-subtle);
          border-radius: var(--ds-border-radius);
          overflow: hidden;
        }

        /* Summary section in expanded view */
        .summary {
          padding: var(--ds-spacing-md);
          border-bottom: 1px solid var(--ds-color-border);
        }

        .summary-header {
          display: flex;
          align-items: center;
          gap: var(--ds-spacing-xs);
          font-size: var(--ds-font-size-small);
          font-weight: var(--ds-font-weight-bold);
          color: var(--ds-color-primary);
          text-transform: uppercase;
          letter-spacing: 0.05em;
          margin-bottom: var(--ds-spacing-sm);
        }

        .summary-header svg {
          width: var(--ds-font-size-base);
          height: var(--ds-font-size-base);
        }

        .summary-text {
          font-size: var(--ds-font-size-base);
          line-height: var(--ds-line-height);
          color: var(--ds-color-text);
          font-weight: var(--ds-font-weight-medium);
        }

        /* Transcript section in expanded view */
        .transcript-section {
          padding: var(--ds-spacing-md);
        }

        .transcript-header {
          display: flex;
          align-items: center;
          gap: var(--ds-spacing-xs);
          font-size: var(--ds-font-size-small);
          font-weight: var(--ds-font-weight-bold);
          color: var(--ds-color-text-secondary);
          text-transform: uppercase;
          letter-spacing: 0.05em;
          margin-bottom: var(--ds-spacing-sm);
        }

        .transcript-header svg {
          width: var(--ds-font-size-base);
          height: var(--ds-font-size-base);
        }

        .transcript-text {
          font-size: var(--ds-font-size-small);
          line-height: var(--ds-line-height);
          color: var(--ds-color-text-secondary);
          font-style: italic;
        }

        .transcript-loading,
        .transcript-pending,
        .transcript-unavailable {
          font-size: var(--ds-font-size-small);
          color: var(--ds-color-text-secondary);
          display: flex;
          align-items: center;
          gap: var(--ds-spacing-sm);
          font-style: italic;
        }

        .spinner-small {
          display: inline-block;
          width: var(--ds-font-size-base);
          height: var(--ds-font-size-base);
          color: var(--ds-color-primary);
          animation: spin 0.8s linear infinite;
        }

        .spinner-small svg {
          width: 100%;
          height: 100%;
        }

        /* Hidden audio element */
        audio {
          display: none;
        }

        /* Confirmation Modal */
        .confirm-modal-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.5);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 10000;
          opacity: 0;
          visibility: hidden;
          transition: opacity var(--ds-transition-duration), visibility var(--ds-transition-duration);
        }

        .confirm-modal-overlay.visible {
          opacity: 1;
          visibility: visible;
        }

        .confirm-modal {
          background: var(--ds-color-background);
          border-radius: var(--ds-border-radius-large);
          padding: var(--ds-spacing-xl);
          max-width: 400px;
          width: 90%;
          box-shadow: 0 4px 24px rgba(0, 0, 0, 0.2);
          transform: scale(0.95);
          transition: transform var(--ds-transition-duration);
        }

        .confirm-modal-overlay.visible .confirm-modal {
          transform: scale(1);
        }

        .confirm-modal-title {
          font-size: var(--ds-font-size-large);
          font-weight: var(--ds-font-weight-bold);
          color: var(--ds-color-text);
          margin-bottom: var(--ds-spacing-sm);
        }

        .confirm-modal-message {
          font-size: var(--ds-font-size-base);
          color: var(--ds-color-text-secondary);
          margin-bottom: var(--ds-spacing-xl);
          line-height: var(--ds-line-height);
        }

        .confirm-modal-buttons {
          display: flex;
          justify-content: flex-end;
          gap: var(--ds-spacing-sm);
        }

        .confirm-modal-btn {
          padding: var(--ds-spacing-sm) var(--ds-spacing-lg);
          border-radius: var(--ds-border-radius);
          font-size: var(--ds-font-size-base);
          font-weight: var(--ds-font-weight-medium);
          cursor: pointer;
          transition: opacity var(--ds-transition-duration);
          border: none;
        }

        .confirm-modal-btn:hover {
          opacity: 0.85;
        }

        .confirm-modal-btn.cancel {
          background: var(--ds-color-surface-subtle);
          color: var(--ds-color-text);
          border: 1px solid var(--ds-color-border);
        }

        .confirm-modal-btn.confirm {
          background: var(--ds-color-danger);
          color: white;
        }
      </style>

      <div class="container ${this.displayOptions.variant === 'card' ? 'card' : ''} ${this.getClassNames()}" part="container${this.displayOptions.variant === 'card' ? ' card' : ''}" role="region" aria-label="${this.escapeHtml(this.listTitle())}">
        ${this.displayOptions.variant === 'card' ? this.renderCardHeader() : ''}
        ${this.renderContent()}
      </div>

      <!-- Confirmation Modal -->
      <div class="confirm-modal-overlay ${this.showDeleteConfirm ? 'visible' : ''}"
           part="confirm-modal-overlay"
           role="dialog"
           aria-modal="true"
           aria-hidden="${!this.showDeleteConfirm}"
           aria-labelledby="confirm-modal-title">
        <div class="confirm-modal" part="confirm-modal">
          <div class="confirm-modal-title" id="confirm-modal-title" part="confirm-modal-title">
            ${this.t('voicemails.deleteTitle')}
          </div>
          <div class="confirm-modal-message" part="confirm-modal-message">
            ${this.t('voicemails.deleteConfirm')}
          </div>
          <div class="confirm-modal-buttons" part="confirm-modal-buttons">
            <button class="confirm-modal-btn cancel" part="confirm-modal-cancel" data-action="cancel-delete">
              ${this.t('common.cancel')}
            </button>
            <button class="confirm-modal-btn confirm" part="confirm-modal-confirm" data-action="confirm-delete">
              ${this.t('common.delete')}
            </button>
          </div>
        </div>
      </div>
    `;

    this.attachEventListeners();
  }

  /**
   * A message in the card variant: everything at a glance and a player on
   * the row, so a dashboard needs no tap to read or play it.
   */
  private renderCardRow(vm: Voicemail): string {
    const id = this.escapeHtml(vm.id);
    const playing = this.isPlaying && this.playingId === vm.id;
    const loaded = this.playingId === vm.id;
    const at = loaded ? this.currentTime : 0;
    const length = loaded && this.duration > 0 ? this.duration : vm.duration_seconds;
    const percent = length > 0 ? (at / length) * 100 : 0;
    const when = formatWhen(
      new Date(vm.created_at),
      new Date(),
      this.formatting.dateLocale || 'en-US',
      (time) => this.t('voicemails.yesterdayAt', { time })
    );
    const mailbox =
      this.displayOptions.showMailbox && vm.owner
        ? this.mailboxNames.get(vm.owner) || this.t('voicemails.unknownMailbox')
        : '';
    // The API nulls the audio when it withholds the voicemail's content, and the
    // transcript with it.
    const withheld = !vm.audio_url;
    const transcriptOpen = !withheld && this.openTranscripts.has(vm.id);
    const transcriptLabel = this.t(
      transcriptOpen ? 'voicemails.hideTranscript' : 'voicemails.showTranscript'
    );
    const markLabel = this.t('voicemails.markAsRead');
    const playLabel = this.t(playing ? 'common.pause' : 'common.play');
    const itemClasses = [
      'voicemail-item',
      'card-row',
      this.classes.item,
      !vm.is_read && this.classes.itemUnread,
    ]
      .filter(Boolean)
      .join(' ');
    return `
      <div class="${itemClasses}" part="voicemail-item" data-id="${id}" role="listitem">
        <div class="card-row-top">
          <span class="caller-name ${vm.from_name ? '' : 'unknown'}" part="caller-name">${this.escapeHtml(vm.from_name || this.t('voicemails.unknownCaller'))}</span>
          ${this.displayOptions.showTimestamp ? `<span class="timestamp" part="timestamp">${this.escapeHtml(when)}</span>` : ''}
        </div>
        ${vm.from_number ? `<div class="card-row-number">${renderCopyNumber(vm.from_number, this.copyLabels())}</div>` : ''}
        ${mailbox ? `<p class="card-row-meta" part="mailbox">${this.escapeHtml(mailbox)}</p>` : ''}
        ${vm.summary ? `<p class="card-row-summary" part="summary-text">${this.escapeHtml(vm.summary)}</p>` : ''}
        <div class="card-row-controls ${this.classes.player || ''}" part="controls-row" data-player="${id}">
          <button type="button" class="play-btn" part="play-button" data-action="play" data-id="${id}" aria-label="${this.escapeHtml(playLabel)}" title="${this.escapeHtml(playLabel)}"${withheld ? ' disabled' : ''}>${this.getIcon(playing ? 'pause' : 'play')}</button>
          ${
            this.displayOptions.showProgressBar
              ? `<div class="progress-row ${this.behaviorOptions.allowSeeking ? '' : 'no-seek'}" part="progress-row" role="slider" aria-label="${this.t('voicemails.progress')}" aria-valuemin="0" aria-valuemax="${Math.round(length)}" aria-valuenow="${Math.round(at)}">
            <div class="progress-bar" part="progress-bar"><div class="progress-fill" part="progress-fill" style="width: ${percent}%"></div></div>
          </div>`
              : ''
          }
          <span class="time-remaining" part="time-remaining">${loaded ? `-${this.formatTime(length - at)}` : this.formatTime(length)}</span>
          ${
            this.displayOptions.showTranscription && !withheld
              ? `<button type="button" class="icon-button" part="transcript-button" data-action="toggle-transcript" data-id="${id}" aria-expanded="${transcriptOpen}" aria-label="${this.escapeHtml(transcriptLabel)}" title="${this.escapeHtml(transcriptLabel)}">${TRANSCRIPT_ICON}</button>`
              : ''
          }
          ${
            this.displayOptions.showMarkAsReadButton && !vm.is_read
              ? `<button type="button" class="icon-button" part="mark-read-button" data-action="mark-read" data-id="${id}" aria-label="${this.escapeHtml(markLabel)}" title="${this.escapeHtml(markLabel)}">${MAIL_OPEN_ICON}</button>`
              : ''
          }
        </div>
        ${transcriptOpen ? `<div class="card-row-transcript" part="transcript-section" data-transcript-for="${id}" data-compact>${this.renderTranscriptContent(vm.id, true)}</div>` : ''}
        ${this.markReadFailed.has(vm.id) ? `<p class="mark-read-failed" part="mark-read-failed" role="alert">${this.t('voicemails.markAsReadFailed')}</p>` : ''}
      </div>`;
  }

  private copyLabels() {
    return {
      copy: (number: string) => this.t('voicemails.copyNumber', { number }),
      copied: this.t('voicemails.copied'),
    };
  }

  /** What the list shows, as its title: unread or all, one mailbox or every. */
  private listTitle(): string {
    return this.t(this.listOptions.unreadOnly ? 'voicemails.titleUnread' : 'voicemails.title');
  }

  /** The card variant's header: the title, and which messages, in what order. */
  private renderCardHeader(): string {
    const days = this.listOptions.receivedWithinDays;
    const order = this.listOptions.order === 'oldest' ? 'Oldest' : 'Newest';
    const description =
      days === undefined
        ? this.t(`voicemails.description${order}`)
        : this.t(`voicemails.descriptionWithin${order}`, { count: days });
    return `
      <div class="card-header" part="card-header">
        <h2 class="card-title" part="card-title">${this.escapeHtml(this.listTitle())}</h2>
        <p class="card-description" part="card-description">${this.escapeHtml(description)}</p>
      </div>`;
  }

  /**
   * Render content based on state
   */
  private renderContent(): string {
    if (this.isLoading) {
      return `
        <div class="loading ${this.classes.loading || ''}" part="loading" role="status" aria-live="polite">
          <slot name="loading">
            <div class="spinner" part="spinner" aria-hidden="true">${this.getIcon('spinner')}</div>
            <p>${this.t('voicemails.loading')}</p>
          </slot>
        </div>
      `;
    }

    if (this.error) {
      return `
        <div class="error ${this.classes.error || ''}" part="error" role="alert">
          <slot name="error">
            <p>${this.error}</p>
          </slot>
        </div>
      `;
    }

    if (this.mailbox === undefined) {
      return `
        <div class="empty ${this.classes.empty || ''}" part="empty" role="status">
          <slot name="empty">
            <p>${this.t('voicemails.noUserId')}</p>
          </slot>
        </div>
      `;
    }

    if (this.voicemails.length === 0) {
      return `
        <div class="empty ${this.classes.empty || ''}" part="empty" role="status">
          <slot name="empty">
            <p>${this.t(this.listOptions.unreadOnly ? 'voicemails.emptyUnread' : 'voicemails.empty')}</p>
          </slot>
        </div>
      `;
    }

    return this.renderVoicemailList();
  }

  /**
   * Render the voicemail list
   */
  private renderVoicemailList(): string {
    const items = this.voicemails
      .map((vm) => {
        const isExpanded = this.expandedId === vm.id;
        const isUnread = !vm.is_read;
        const callerName = this.escapeHtml(vm.from_name || 'Unknown');
        const phoneFormatted = this.escapeHtml(this.formatPhoneNumber(vm.from_number));

        if (this.justRead.has(vm.id)) {
          return `
          <div class="voicemail-item read-undo ${this.classes.item || ''}" part="voicemail-item voicemail-item-undo" data-id="${vm.id}" role="listitem">
            <span class="undo-text" part="undo-text" role="status">${this.t('voicemails.markedRead')}</span>
            <button type="button" class="undo-btn" part="undo-button" data-action="undo-read" data-id="${vm.id}">${this.t('voicemails.undo')}</button>
          </div>`;
        }

        if (this.displayOptions.variant === 'card') return this.renderCardRow(vm);

        // Use custom row renderer if provided
        const customRow = this.customRowRenderer ? this.customRowRenderer(vm) : null;
        const mailbox =
          this.displayOptions.showMailbox && vm.owner
            ? this.mailboxNames.get(vm.owner) || this.t('voicemails.unknownMailbox')
            : '';
        const markLabel = this.t('voicemails.markAsRead');
        const markButton =
          this.displayOptions.showMarkAsReadButton && isUnread
            ? `<button type="button" class="mark-read-btn" part="mark-read-button" data-action="mark-read" data-id="${vm.id}" aria-label="${this.escapeHtml(markLabel)}" title="${this.escapeHtml(markLabel)}">${MAIL_OPEN_ICON}</button>`
            : '';

        // Build item classes
        const itemClasses = ['voicemail-item'];
        if (isExpanded) itemClasses.push('expanded');
        if (this.classes.item) itemClasses.push(this.classes.item);
        if (isExpanded && this.classes.itemExpanded) itemClasses.push(this.classes.itemExpanded);
        if (isUnread && this.classes.itemUnread) itemClasses.push(this.classes.itemUnread);

        return `
          <div class="${itemClasses.join(' ')}"
               part="voicemail-item ${isExpanded ? 'voicemail-item-expanded' : ''} ${isUnread ? 'voicemail-item-unread' : ''}"
               data-id="${vm.id}"
               role="listitem"
               tabindex="0"
               aria-expanded="${isExpanded}"
               aria-label="${callerName}, ${phoneFormatted}, ${this.formatDateShort(vm.created_at)}">
            <div class="voicemail-row" part="voicemail-row">
              ${
                customRow !== null
                  ? customRow
                  : `
                <span class="unread-dot ${isUnread ? '' : 'hidden'}" part="unread-indicator" aria-hidden="true"></span>
                <div class="row-content ${mailbox ? 'has-mailbox' : ''}" part="row-content">
                  <span class="caller-name ${isUnread ? 'unread' : ''}" part="caller-name">${callerName}</span>
                  <span class="phone-number-collapsed" part="phone-number">${phoneFormatted}</span>
                  ${mailbox ? `<span class="mailbox" part="mailbox">${this.escapeHtml(mailbox)}</span>` : ''}
                  ${vm.summary ? `<span class="summary-preview" part="summary-preview">${this.escapeHtml(vm.summary)}</span>` : ''}
                  ${this.displayOptions.showTimestamp ? `<span class="timestamp" part="timestamp">${this.formatDateShort(vm.created_at)}</span>` : ''}
                  ${this.displayOptions.showDuration ? `<span class="duration" part="duration">${this.formatTime(vm.duration_seconds)}</span>` : ''}
                </div>
                <span class="row-end" part="row-end">
                  ${markButton}
                  <span class="chevron" part="chevron" aria-hidden="true">${this.getIcon('chevronRight')}</span>
                </span>
              `
              }
            </div>
            ${this.markReadFailed.has(vm.id) ? `<p class="mark-read-failed" part="mark-read-failed" role="alert">${this.t('voicemails.markAsReadFailed')}</p>` : ''}
            ${isExpanded ? this.renderExpandedDetail(vm) : ''}
          </div>
        `;
      })
      .join('');

    return `
      <div class="voicemail-list ${this.classes.list || ''}" part="voicemail-list" role="list" aria-label="${this.t('voicemails.title')}">
        ${items}
      </div>
      ${
        this.nextPageUrl
          ? `
      <div class="load-more-container" part="load-more-container">
        <button
          id="load-more-btn"
          class="load-more-btn"
          part="load-more-button"
          aria-label="${this.t('common.loadMore')}"
          ${this.isLoadingMore ? 'disabled' : ''}>
          ${this.isLoadingMore ? this.t('common.loading') : this.t('common.loadMore')}
        </button>
      </div>
      `
          : ''
      }
    `;
  }

  /**
   * Render expanded voicemail detail
   */
  /**
   * Render the sentiment badge shown beside the summary header.
   *
   * A plain neutral reading is deliberately not rendered: the scale is
   * calibrated so routine voicemails land neutral, so badging every one of them
   * would be noise rather than signal.
   *
   * The exception is a neutral score with a high magnitude, which means feeling
   * ran high on both sides and cancelled out rather than that nobody cared.
   * That is shown as "Mixed" — the label the data model dropped in favour of
   * deriving it from the pair.
   */
  private renderSentimentBadge(sentiment?: Sentiment | null): string {
    if (!sentiment) return '';

    const polarized = sentiment.overall === 'neutral' && sentiment.magnitude >= MIXED_MAGNITUDE;
    const variant = polarized ? 'mixed' : sentiment.overall;
    if (variant === 'neutral') return '';

    const labels: Record<string, string> = {
      positive: this.t('voicemails.sentimentPositive'),
      negative: this.t('voicemails.sentimentNegative'),
      mixed: this.t('voicemails.sentimentMixed'),
    };
    const label = labels[variant];
    if (!label) return '';

    const tooltip = `${sentiment.score} / ${sentiment.magnitude}`;
    return `<span class="sentiment-badge ${variant}" part="sentiment-badge" title="${this.escapeHtml(
      tooltip
    )}">${this.escapeHtml(label)}</span>`;
  }

  private renderExpandedDetail(vm: Voicemail): string {
    const callerName = this.escapeHtml(vm.from_name || 'Unknown');
    const phoneFormatted = this.escapeHtml(this.formatPhoneNumber(vm.from_number));
    const isCurrentlyPlaying = this.isPlaying && this.playingId === vm.id;
    const withheld = !vm.audio_url;
    const isLoaded = this.playingId === vm.id;
    const at = isLoaded ? this.currentTime : 0;
    const length = isLoaded ? this.duration : 0;
    const progressPercent = length > 0 ? (at / length) * 100 : 0;
    const canSeek = this.behaviorOptions.allowSeeking;

    return `
      <div class="voicemail-detail" part="voicemail-detail" data-detail-id="${vm.id}" data-player="${vm.id}">
        <!-- Row 1: Caller ID -->
        <div class="detail-caller" part="detail-caller">${callerName}</div>

        <!-- Row 2: Phone number -->
        <div class="detail-phone" part="detail-phone">${phoneFormatted}</div>

        <!-- Row 3: Timestamp -->
        ${this.displayOptions.showTimestamp ? `<div class="detail-date" part="detail-date">${this.formatDateLong(vm.created_at)}</div>` : ''}

        <!-- Row 4: Progress bar -->
        ${
          this.displayOptions.showProgressBar
            ? `
        <div class="progress-row ${canSeek ? '' : 'no-seek'}" part="progress-row"
             role="slider"
             aria-label="${this.t('voicemails.progress')}"
             aria-valuemin="0"
             aria-valuemax="${length || vm.duration_seconds}"
             aria-valuenow="${at}">
          <span class="time-current" part="time-current">${this.formatTime(at)}</span>
          <div class="progress-bar" part="progress-bar" data-action="${canSeek ? 'seek' : ''}">
            <div class="progress-fill" part="progress-fill" style="width: ${progressPercent}%"></div>
            ${canSeek ? `<div class="progress-handle" part="progress-handle" style="left: ${progressPercent}%"></div>` : ''}
          </div>
          <span class="time-remaining" part="time-remaining">-${this.formatTime(length - at || vm.duration_seconds)}</span>
        </div>
        `
            : ''
        }

        <!-- Row 5: Play button (left) + Action buttons (right) -->
        <div class="controls-row ${this.classes.player || ''}" part="controls-row">
          <button class="play-btn" part="play-button"
                  data-action="play"
                  data-id="${vm.id}"
                  aria-label="${isCurrentlyPlaying ? this.t('common.pause') : this.t('common.play')}"
                  ${withheld ? 'disabled' : ''}>
            ${isCurrentlyPlaying ? this.getIcon('pause') : this.getIcon('play')}
          </button>
          <div class="action-buttons ${this.classes.actions || ''}" part="action-buttons">
            ${
              this.displayOptions.showMarkAsReadButton && !vm.is_read
                ? `
            <button class="action-btn mark-read" part="mark-read-button"
                    data-action="mark-read"
                    data-id="${vm.id}"
                    aria-label="${this.t('voicemails.markAsRead')}">
              ${MAIL_OPEN_ICON}
              ${this.t('voicemails.markAsRead')}
            </button>
            `
                : ''
            }
            ${
              this.displayOptions.showCallbackButton && this.callerUserId
                ? `
            <button class="action-btn call" part="callback-button"
                    data-action="call"
                    data-number="${this.escapeHtml(vm.from_number)}"
                    aria-label="${this.t('common.call')}">
              ${this.getIcon('phone')}
              ${this.t('common.call')}
            </button>
            `
                : ''
            }
            ${
              this.displayOptions.showDeleteButton
                ? `
            <button class="action-btn delete" part="delete-button"
                    data-action="delete"
                    data-id="${vm.id}"
                    aria-label="${this.t('common.delete')}">
              ${this.getIcon('trash')}
              ${this.t('common.delete')}
            </button>
            `
                : ''
            }
          </div>
        </div>

        <!-- Row 6: Summary + Transcript in unified container -->
        ${
          vm.summary || vm.sentiment || (this.displayOptions.showTranscription && !withheld)
            ? `
        <div class="transcription-container" part="transcription-container">
          ${
            // Summary and sentiment are independent best-effort outputs — either
            // can be absent — so this block renders for whichever arrived. A
            // short, angry voicemail may well have sentiment and no summary, and
            // that badge is the whole point of the feature.
            vm.summary || vm.sentiment
              ? `
          <div class="summary" part="summary">
            <div class="summary-header" part="summary-header">
              ${this.getIcon('sparkle')}
              ${vm.summary ? this.t('voicemails.summary') : this.t('voicemails.sentiment')}
              ${this.renderSentimentBadge(vm.sentiment)}
            </div>
            ${
              vm.summary
                ? `<div class="summary-text" part="summary-text">${this.escapeHtml(vm.summary)}</div>`
                : ''
            }
          </div>
          `
              : ''
          }
          ${
            this.displayOptions.showTranscription && !withheld
              ? `
          <div class="transcript-section" part="transcript-section" data-transcript-for="${this.escapeHtml(vm.id)}">
            ${this.renderTranscriptContent(vm.id)}
          </div>
          `
              : ''
          }
        </div>
        `
            : ''
        }
      </div>
    `;
  }

  // ============================================================================
  // Event Handling
  // ============================================================================

  /**
   * Attach event listeners
   */
  private attachEventListeners(): void {
    if (!this.shadowRoot) return;

    // Load more button
    const loadMoreBtn = this.shadowRoot.getElementById('load-more-btn');
    loadMoreBtn?.addEventListener('click', () => this.loadMore());

    // Item click to expand/collapse (works on both collapsed row and expanded detail header)
    const items = this.shadowRoot.querySelectorAll('.voicemail-item');
    items.forEach((item) => {
      // Click handler
      item.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        // Don't toggle if clicking on buttons or interactive elements
        if (
          target.closest('button') ||
          target.closest('.progress-row') ||
          target.closest('.transcription')
        )
          return;

        // A card row shows everything already; it does not open.
        if (item.classList.contains('card-row')) return;
        const id = item.getAttribute('data-id');
        // Only expand, don't collapse when clicking on already expanded item
        if (id && this.expandedId !== id) this.toggleExpand(id);
      });

      // Keyboard handler
      item.addEventListener('keydown', (e) => {
        const key = (e as KeyboardEvent).key;
        if (item.classList.contains('card-row')) return;
        if (key === 'Enter' || key === ' ') {
          const id = item.getAttribute('data-id');
          if (id && this.expandedId !== id) {
            e.preventDefault();
            this.toggleExpand(id);
          }
        }
      });
    });

    // Play button
    const playBtns = this.shadowRoot.querySelectorAll('[data-action="play"]');
    playBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        if (id) this.togglePlayPause(id);
      });
    });

    // Progress bar seek (click anywhere on progress row)
    const progressRows = this.shadowRoot.querySelectorAll('.progress-row');
    progressRows.forEach((row) => {
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        if (row.classList.contains('no-seek')) return;
        this.handleSeek(e as MouseEvent, row as HTMLElement);
      });
    });

    // Progress handle drag
    const progressHandles = this.shadowRoot.querySelectorAll('.progress-handle');
    progressHandles.forEach((handle) => {
      handle.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        this.startDrag(handle as HTMLElement);
      });
    });

    // Delete button
    const deleteBtns = this.shadowRoot.querySelectorAll('[data-action="delete"]');
    deleteBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        if (id) {
          this.requestDelete(id);
        }
      });
    });

    // The card variant's transcript toggle, and its copy buttons
    for (const btn of this.shadowRoot.querySelectorAll<HTMLElement>(
      '[data-action="toggle-transcript"]'
    )) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleTranscript(btn.dataset.id ?? '');
      });
    }
    attachCopyButtons(this.shadowRoot, this.copyLabels());

    // Mark as read, and its Undo
    for (const btn of this.shadowRoot.querySelectorAll<HTMLElement>('[data-action="mark-read"]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.markReadWithUndo(btn.dataset.id ?? '');
      });
    }
    for (const btn of this.shadowRoot.querySelectorAll<HTMLElement>('[data-action="undo-read"]')) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.undoMarkRead(btn.dataset.id ?? '');
      });
    }

    // Call button
    const callBtns = this.shadowRoot.querySelectorAll('[data-action="call"]');
    callBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const phoneNumber = btn.getAttribute('data-number');
        if (phoneNumber) {
          this.initiateCall(phoneNumber);
        }
      });
    });

    // Confirmation modal - Cancel button
    const cancelBtn = this.shadowRoot.querySelector('[data-action="cancel-delete"]');
    cancelBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hideConfirmModal();
    });

    // Confirmation modal - Confirm button
    const confirmBtn = this.shadowRoot.querySelector('[data-action="confirm-delete"]');
    confirmBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handleConfirmDelete();
    });

    // Confirmation modal - Click outside to close
    const modalOverlay = this.shadowRoot.querySelector('.confirm-modal-overlay');
    modalOverlay?.addEventListener('click', (e) => {
      if (e.target === modalOverlay) {
        this.hideConfirmModal();
      }
    });

    // Confirmation modal - Escape key to close
    modalOverlay?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Escape') {
        this.hideConfirmModal();
      }
    });
  }

  /**
   * The mailbox to list: a user id or a shared voicemail box id, or `null` for
   * every mailbox in the account.
   */
  setMailbox(owner: string | null): void {
    if (owner === this.mailbox) return;
    this.mailbox = owner;
    this.lastSignature = null;
    if (this.isInitialized) {
      this.loadData();
    }
  }

  /**
   * @deprecated Use `setMailbox`, which also takes a shared voicemail box or
   * every mailbox. Removed in the next major version.
   */
  // NEXT MAJOR: delete; setMailbox covers it.
  setUserId(userId: string): void {
    this.setMailbox(userId);
  }

  /** Which voicemails to list, and in what order (partial override). */
  setListOptions(options: VoicemailListOptions): void {
    const next = this.mergeIfChanged(this.listOptions, options);
    if (!next) return;
    this.listOptions = next;
    this.lastSignature = null;
    if (this.isInitialized && this.mailbox !== undefined) this.loadData();
  }
}

// Register the custom element
if (typeof window !== 'undefined' && !customElements.get('dialstack-voicemails')) {
  customElements.define('dialstack-voicemails', VoicemailsComponent);
}
