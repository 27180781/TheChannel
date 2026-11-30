import { Component, OnInit } from '@angular/core';
import { NbButtonModule, NbCardModule, NbDialogRef, NbIconModule, NbSpinnerModule, NbTooltipModule } from '@nebular/theme';
import { AdminService, NamedReader } from '../../../../../services/admin.service';
import { ReaderListComponent } from '../../../../shared/reader-list.component';

/** "מי צפה": the signed-in readers who saw one post, for the channel's managers. */
@Component({
  selector: 'app-message-viewers',
  standalone: true,
  imports: [NbCardModule, NbButtonModule, NbIconModule, NbSpinnerModule, NbTooltipModule, ReaderListComponent],
  template: `
    <nb-card class="mv">
      <nb-card-header class="mv__head">
        <div>
          <h2 class="mv__title">מי צפה בהודעה</h2>
          <p class="mv__sub">
            קוראים שצפו בהודעה כשהם מחוברים עם גוגל, מהצפייה האחרונה לראשונה.
            אורחים לא מזוהים ולכן לא מופיעים כאן, וגם צוות הערוץ לא נספר.
          </p>
        </div>
        <button nbButton ghost shape="round" size="small" type="button" (click)="dialogRef.close()" aria-label="סגירה" nbTooltip="סגירה">
          <nb-icon icon="close-outline"></nb-icon>
        </button>
      </nb-card-header>
      <nb-card-body>
        @if (loading) {
          <div class="mv__state" [nbSpinner]="true" nbSpinnerStatus="primary" nbSpinnerMessage="טוענים…"></div>
        } @else if (failed) {
          <div class="mv__state">
            <strong>לא הצלחנו לטעון את הרשימה</strong>
            <button nbButton status="primary" size="small" type="button" (click)="load()">ניסיון נוסף</button>
          </div>
        } @else {
          <p class="mv__summary">
            <strong>{{ viewers.length }}</strong> מחוברים צפו בהודעה
            @if (views > 0) { · {{ views }} צפיות בסך הכל, כולל אורחים וכניסות חוזרות }
          </p>
          @if (viewers.length) {
            <app-reader-list [readers]="viewers" [fileName]="'message-' + messageId + '-viewers'" timeLabel="צפה לראשונה"></app-reader-list>
          } @else {
            <div class="mv__state">
              <strong>עדיין אף קורא מחובר לא צפה בהודעה</strong>
              <span>הרשימה מתמלאת מרגע שהאפשרות נוספה לערוץ. צפיות מלפני כן לא נשמרו.</span>
            </div>
          }
        }
      </nb-card-body>
    </nb-card>
  `,
  styles: [`
    .mv { width: min(92vw, 480px); margin: 0; }
    .mv__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.75rem; }
    .mv__title { margin: 0; font-size: 1.15rem; font-weight: 800; color: var(--text-basic-color); }
    .mv__sub { margin: 0.25rem 0 0; font-size: 0.85rem; line-height: 1.5; color: var(--text-hint-color); }
    .mv__summary { margin: 0 0 0.75rem; }
    .mv__state {
      min-height: 5rem; display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 0.4rem; text-align: center; color: var(--text-hint-color);
    }
    .mv__state strong { color: var(--text-basic-color); }
  `],
})
export class MessageViewersComponent implements OnInit {
  messageId = 0;
  viewers: NamedReader[] = [];
  views = 0;
  loading = true;
  failed = false;

  constructor(public dialogRef: NbDialogRef<MessageViewersComponent>, private adminService: AdminService) {}

  ngOnInit() {
    this.load();
  }

  load() {
    this.loading = true;
    this.failed = false;
    this.adminService.getMessageViewers(this.messageId)
      .then(res => {
        this.viewers = res?.viewers ?? [];
        this.views = res?.views ?? 0;
      })
      .catch(() => { this.failed = true; })
      .finally(() => { this.loading = false; });
  }
}
