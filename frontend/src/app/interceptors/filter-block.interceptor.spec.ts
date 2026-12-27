import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FilterBlockService } from '../services/filter-block.service';
import { filterBlockInterceptor } from './filter-block.interceptor';

describe('filterBlockInterceptor', () => {
  let http: HttpClient, ctl: HttpTestingController, svc: FilterBlockService;
  const html = { 'Content-Type': 'text/html; charset=utf-8' };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([filterBlockInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    ctl = TestBed.inject(HttpTestingController);
    svc = TestBed.inject(FilterBlockService);
  });

  function answer(url: string, status: number, headers: Record<string, string> = {}) {
    http.get(url).subscribe({ error: () => {} });
    ctl.expectOne(url).flush('x', { status, statusText: 's', headers });
  }

  it('recognises a block page', () => {
    answer('/api/channel/a/info', 418);
    expect(svc.blocked()).toBeTrue();
  });

  it('recognises an HTML 403', () => {
    answer('/api/channel/a/messages', 403, html);
    expect(svc.blocked()).toBeTrue();
  });

  it('ignores our own refusals, a restarting server and unessential calls', () => {
    answer('/api/channel/a/info', 403, { 'Content-Type': 'application/json' });
    answer('/api/user-info', 401, { 'Content-Type': 'text/plain' });
    answer('/api/channel/a/info', 502, html);
    answer('/api/channel/a/info', 404, html);
    answer('/api/channel/a/ads/settings', 418);
    expect(svc.blocked()).toBeFalse();
  });

  it('clears once messages load', () => {
    answer('/api/channel/a/messages', 418);
    http.get('/api/channel/a/messages').subscribe();
    ctl.expectOne('/api/channel/a/messages').flush([]);
    expect(svc.blocked()).toBeFalse();
  });
});
