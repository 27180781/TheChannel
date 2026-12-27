import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs';
import { FilterBlockService } from '../services/filter-block.service';

// The calls a visitor cannot do without: reading a channel, the lists of
// channels, and signing in. A block on anything else (ads, statistics) leaves
// the page usable and is not worth a notice.
const ESSENTIAL = /^\/(api\/(channel\/[^/]+\/(info|messages)|user-info|my-channels|public\/channels)|auth\/(google|login))$/;

/**
 * True when the answer is a filter's block page. The backend answers these
 * routes with JSON or plain text, never HTML and never 418 (the status
 * NetFree blocks with). HTML with 404 or 5xx is left out: that is the hosting
 * proxy's own page while the server restarts.
 */
export function isFilterBlock(err: HttpErrorResponse): boolean {
  if (err.status === 418) return true;
  const html = (err.headers?.get('Content-Type') || '').toLowerCase().startsWith('text/html');
  return html && [200, 403, 451].includes(err.status);
}

export const filterBlockInterceptor: HttpInterceptorFn = (req, next) => {
  const url = new URL(req.url, window.location.origin);
  if (url.origin !== window.location.origin || !ESSENTIAL.test(url.pathname)) return next(req);

  const filterBlock = inject(FilterBlockService);
  // Cleared only by the request that can prove it: a sign-in check that gets
  // through says nothing about a channel that is still blocked.
  const readsChannel = /\/messages$/.test(url.pathname);
  return next(req).pipe(tap({
    next: event => { if (readsChannel && event instanceof HttpResponse) filterBlock.clear(); },
    error: (err: unknown) => {
      if (err instanceof HttpErrorResponse && isFilterBlock(err)) filterBlock.mark();
    },
  }));
};
