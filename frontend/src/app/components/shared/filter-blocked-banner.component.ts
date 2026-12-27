import { Component } from '@angular/core';
import { NbButtonModule, NbIconModule } from '@nebular/theme';
import { FilterBlockService } from '../../services/filter-block.service';
import { ShareService } from '../../services/share.service';

/**
 * Shown on every screen while the visitor's internet filter blocks the
 * addresses the channels load from (FilterBlockService). It says the channel
 * itself is fine and hands over a ready request to send to the filter.
 */
@Component({
  selector: 'app-filter-blocked-banner',
  standalone: true,
  imports: [NbButtonModule, NbIconModule],
  template: `
    @if (filterBlock.blocked() && !closed) {
      <section class="fb" role="alert">
        <nb-icon class="fb__icon" icon="shield-outline" aria-hidden="true"></nb-icon>
        <div class="fb__body">
          <strong>סינון האינטרנט שלכם חוסם את תוכן הערוצים</strong>
          <p>הערוצים פעילים וההודעות שמורות. כדי לראות אותם צריך לבקש מחברת הסינון (נטפרי, אתרוג או אחרת) לפתוח את הכתובת. הכנו לכם נוסח מוכן.</p>
          <div class="fb__actions">
            <button nbButton size="small" status="primary" type="button" (click)="copy()">
              {{ copied ? 'הנוסח הועתק ✓' : 'העתקת נוסח הפנייה' }}
            </button>
            <button nbButton ghost size="small" status="basic" type="button" (click)="closed = true">סגירה</button>
          </div>
          @if (copyFailed) {
            <textarea class="fb__text" readonly rows="6" aria-label="נוסח הפנייה לחברת הסינון" [value]="requestText"></textarea>
          }
        </div>
      </section>
    }
  `,
  styles: [`
    :host { position: fixed; inset-inline: 0; top: calc(5rem + env(safe-area-inset-top, 0px)); z-index: 1200; pointer-events: none; display: flex; justify-content: center; padding: 0 1rem; }
    .fb { pointer-events: auto; display: flex; gap: .75rem; width: 100%; max-width: 520px; padding: 1rem 1.1rem; border-radius: 16px; background: #fff; color: #1f2a44; border: 1px solid #f3c969; box-shadow: 0 16px 40px -16px rgba(15, 23, 42, .5); line-height: 1.5; }
    .fb__icon { flex-shrink: 0; font-size: 1.6rem; color: #b45309; }
    .fb__body { flex: 1; min-width: 0; }
    .fb p { margin: .25rem 0 .75rem; font-size: .92rem; }
    .fb__actions { display: flex; flex-wrap: wrap; gap: .5rem; }
    .fb__text { width: 100%; margin-top: .75rem; font: inherit; font-size: .85rem; }
  `],
})
export class FilterBlockedBannerComponent {
  closed = false;
  copied = false;
  copyFailed = false;

  constructor(readonly filterBlock: FilterBlockService, private share: ShareService) {}

  get requestText(): string {
    const { origin, pathname } = window.location;
    const page = /^\/channel\/[^/]+/.exec(pathname)?.[0] ?? '/';
    return [
      'שלום רב,',
      'אבקש לפתוח את מערכת הערוצים. הדף עצמו נפתח, אבל תוכן הערוץ נחסם ולכן הוא נראה ריק.',
      `הדף: ${origin}${page}`,
      `הכתובות שמהן נטען התוכן: ${origin}/api/ ו-${origin}/auth/`,
      'תודה רבה!',
    ].join('\n');
  }

  async copy(): Promise<void> {
    this.copied = await this.share.copy(this.requestText, { quiet: true });
    this.copyFailed = !this.copied;
  }
}
