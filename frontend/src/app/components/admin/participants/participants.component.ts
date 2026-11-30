import { Component, EventEmitter, OnInit, Output } from '@angular/core';
import { NbButtonModule, NbCardModule, NbIconModule, NbSpinnerModule } from '@nebular/theme';
import { AdminService, NamedReader } from '../../../services/admin.service';
import { ReaderListComponent } from '../../shared/reader-list.component';

/** "מי הצטרף": every signed-in reader who joined the channel, for its managers. */
@Component({
  selector: 'app-participants',
  standalone: true,
  imports: [NbCardModule, NbButtonModule, NbIconModule, NbSpinnerModule, ReaderListComponent],
  templateUrl: './participants.component.html',
  styleUrl: './participants.component.scss',
})
export class ParticipantsComponent implements OnInit {
  /** The endpoint answered 403: the role changed since sign-in. */
  @Output() accessDenied = new EventEmitter<void>();

  readers: NamedReader[] = [];
  loading = true;
  loadFailed = false;

  constructor(private adminService: AdminService) {}

  ngOnInit(): void {
    this.load();
  }

  load() {
    this.loading = true;
    this.loadFailed = false;
    this.adminService.getParticipants()
      .then(list => { this.readers = list ?? []; })
      .catch(err => {
        if (err?.status === 403 || err?.status === 401) {
          this.accessDenied.emit();
          return;
        }
        this.loadFailed = true;
      })
      .finally(() => { this.loading = false; });
  }
}
