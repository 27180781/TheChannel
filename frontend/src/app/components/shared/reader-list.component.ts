import { Component, Input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NbButtonModule, NbIconModule, NbInputModule } from '@nebular/theme';
import type { NamedReader } from '../../services/admin.service';
import { formatFullDateTime } from '../../pipes/message-time.pipe';

/**
 * A manager's list of signed-in readers: who saw a post, or who joined the
 * channel. Search appears once the list is long, and the whole list can be
 * downloaded as a CSV that Excel opens with the Hebrew intact.
 */
@Component({
  selector: 'app-reader-list',
  standalone: true,
  imports: [FormsModule, NbButtonModule, NbIconModule, NbInputModule],
  template: `
    @if (readers.length > 8) {
      <div class="rl__tools">
        <input nbInput fullWidth type="search" name="rl-filter" [(ngModel)]="filter"
               placeholder="חיפוש לפי שם או מייל" aria-label="חיפוש ברשימה">
      </div>
    }
    <ul class="rl__list">
      @for (r of shown; track r.email) {
        <li class="rl__item">
          <span class="rl__avatar" aria-hidden="true">{{ initial(r) }}</span>
          <span class="rl__who">
            <span class="rl__name">{{ r.name || r.email }}</span>
            @if (r.name) { <span class="rl__email" dir="ltr">{{ r.email }}</span> }
          </span>
          <span class="rl__at">{{ r.at ? time(r.at) : timeUnknown }}</span>
        </li>
      } @empty {
        <li class="rl__none">אין מי שמתאים לחיפוש</li>
      }
    </ul>
    <div class="rl__foot">
      <button nbButton ghost status="primary" size="small" type="button" (click)="download()">
        <nb-icon icon="download-outline"></nb-icon>
        הורדת הרשימה (CSV)
      </button>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .rl__tools { margin-bottom: 0.5rem; }
    .rl__list { list-style: none; margin: 0; padding: 0; max-height: 55vh; overflow-y: auto; }
    .rl__item {
      display: flex; align-items: center; gap: 0.65rem; padding: 0.5rem 0.25rem;
      border-bottom: 1px solid var(--border-basic-color-3);
    }
    .rl__item:last-child { border-bottom: 0; }
    .rl__avatar {
      flex-shrink: 0; width: 2rem; height: 2rem; border-radius: 50%;
      display: flex; align-items: center; justify-content: center; font-weight: 700;
      background: var(--color-primary-100); color: var(--color-primary-700);
    }
    .rl__who { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .rl__name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rl__email { font-size: 0.8rem; color: var(--text-hint-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: end; }
    .rl__at { flex-shrink: 0; font-size: 0.8rem; color: var(--text-hint-color); }
    .rl__none { padding: 1rem 0; text-align: center; color: var(--text-hint-color); }
    .rl__foot { display: flex; justify-content: flex-end; margin-top: 0.5rem; }
  `],
})
export class ReaderListComponent {
  @Input() readers: NamedReader[] = [];
  /** The CSV's file name, without the extension. */
  @Input() fileName = 'readers';
  /** The column header of the time, e.g. "צפה לראשונה". */
  @Input() timeLabel = 'זמן';
  /** Shown instead of a time that was not kept. */
  @Input() timeUnknown = '';

  filter = '';

  get shown(): NamedReader[] {
    const f = this.filter.trim().toLowerCase();
    if (!f) return this.readers;
    return this.readers.filter(r => r.email.includes(f) || (r.name || '').toLowerCase().includes(f));
  }

  initial(r: NamedReader): string {
    return ((r.name || r.email).trim()[0] || '?').toUpperCase();
  }

  time(at: number): string {
    return formatFullDateTime(new Date(at * 1000));
  }

  download() {
    const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [
      ['שם', 'מייל', this.timeLabel].map(cell).join(','),
      ...this.readers.map(r => [r.name || '', r.email, r.at ? this.time(r.at) : ''].map(cell).join(',')),
    ];
    // BOM so Excel reads the Hebrew right.
    const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.fileName}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
