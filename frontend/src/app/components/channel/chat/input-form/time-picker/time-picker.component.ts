import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  NbButtonModule, NbCardModule, NbDialogRef, NbIconModule, NbInputModule, NbTooltipModule,
} from '@nebular/theme';
import { MessageTimePipe } from '../../../../../pipes/message-time.pipe';

@Component({
  selector: 'app-time-picker',
  imports: [
    NbCardModule,
    NbButtonModule,
    NbInputModule,
    NbIconModule,
    NbTooltipModule,
    FormsModule,
    MessageTimePipe,
  ],
  templateUrl: './time-picker.component.html',
  styleUrl: './time-picker.component.scss'
})
export class TimePickerComponent implements OnInit {

  constructor(
    private dialogRef: NbDialogRef<TimePickerComponent>
  ) { }

  date: Date | undefined = undefined;
  /** Set by the composer when confirming schedules the message at once. */
  commitOnConfirm = false;

  // A scheduled entry opened for editing hands its timestamp over exactly as
  // the wire delivered it (an RFC3339 string). isPreset() below calls
  // getTime() on every render, so coerce once here instead of crashing.
  ngOnInit() {
    if (this.date && !(this.date instanceof Date)) {
      this.date = new Date(this.date as unknown as string);
    }
  }

  /** One-tap choices for the common cases; the picker below stays for anything else. */
  readonly presets: { label: string; at: () => Date }[] = [
    { label: 'בעוד שעה', at: () => new Date(Date.now() + 60 * 60 * 1000) },
    // Past 20:00 the "evening" slot is already tomorrow's; the label says so.
    { label: new Date().getHours() < 20 ? 'הערב ב-20:00' : 'מחר ב-20:00', at: () => this.nextAt(20) },
    { label: 'מחר ב-08:00', at: () => this.nextAt(8, true) },
  ];

  // The native fields speak local "YYYY-MM-DD" and "HH:mm". A day picked
  // before a time gets the next round hour (or the time already chosen), so
  // the hint below always shows a full moment the user can check.
  get minDay(): string { return toDay(new Date()); }
  get dayValue(): string { return this.date ? toDay(this.date) : ''; }
  get timeValue(): string { return this.date ? toTime(this.date) : ''; }

  /** A moment that has passed would be posted on the next tick, not "later". */
  get isPast(): boolean { return !!this.date && this.date.getTime() <= Date.now(); }

  setDay(value: string) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!m) return;
    const base = this.date ?? this.nextRoundHour();
    const d = new Date(base);
    d.setFullYear(+m[1], +m[2] - 1, +m[3]);
    this.date = d;
  }

  setTime(value: string) {
    const m = /^(\d{2}):(\d{2})/.exec(value || '');
    if (!m) return;
    const d = new Date(this.date ?? new Date());
    d.setHours(+m[1], +m[2], 0, 0);
    // A time alone, earlier than now, means tomorrow at that time.
    if (!this.date && d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    this.date = d;
  }

  private nextRoundHour(): Date {
    const d = new Date();
    d.setHours(d.getHours() + 1, 0, 0, 0);
    return d;
  }

  pickPreset(preset: { at: () => Date }) {
    this.date = preset.at();
  }

  isPreset(preset: { at: () => Date }): boolean {
    return !!this.date && Math.abs(this.date.getTime() - preset.at().getTime()) < 60 * 1000;
  }

  // The next occurrence of HH:00 — today if still ahead, otherwise tomorrow.
  private nextAt(hour: number, tomorrow = false): Date {
    const d = new Date();
    d.setHours(hour, 0, 0, 0);
    if (tomorrow || d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d;
  }

  // Cancel closes with undefined on purpose: the composer keeps whatever
  // schedule it already had, rather than silently turning the message live.
  close(ok: boolean = false) {
    if (ok && this.isPast) return;
    ok ? this.dialogRef.close(this.date) : this.dialogRef.close();
  }
}

const pad = (n: number) => String(n).padStart(2, '0');
function toDay(d: Date): string { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function toTime(d: Date): string { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
