import { Injectable, signal } from '@angular/core';

/**
 * Whether an internet filter on the visitor's side (NetFree, Etrog…) answered
 * one of our own requests instead of the server.
 *
 * A filter can let the page itself through and block only the addresses the
 * channels are read from. The visitor then got a working page with nothing in
 * it and no hint of the reason; the notice rendered off this signal
 * (filter-blocked-banner.component.ts) says what happened and what to ask for.
 */
@Injectable({ providedIn: 'root' })
export class FilterBlockService {
  private readonly _blocked = signal(false);
  readonly blocked = this._blocked.asReadonly();

  mark(): void { this._blocked.set(true); }

  /** The same kind of request got through: the address was opened. */
  clear(): void { this._blocked.set(false); }
}
