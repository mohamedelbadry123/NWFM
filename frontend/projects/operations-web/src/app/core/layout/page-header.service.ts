import { Injectable, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { LocaleService } from '../i18n/locale.service';

/** A label in both languages, as everywhere in this app. */
export interface BilingualText {
  readonly en: string;
  readonly ar: string;
}

export interface PageHeader {
  readonly title?: BilingualText;
  readonly subtitle?: BilingualText;
}

/**
 * The title and subtitle in the shell's top bar, as in the management app: read from the deepest
 * route's `data.title` / `data.subtitle`, or set by a page for the current navigation.
 */
@Injectable({ providedIn: 'root' })
export class PageHeaderService {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly locale = inject(LocaleService);

  private readonly routeHeader = signal<PageHeader>({});
  private readonly override = signal<PageHeader | null>(null);

  readonly header = computed<PageHeader>(() => this.override() ?? this.routeHeader());
  readonly title = computed(() => this.text(this.header().title));
  readonly subtitle = computed(() => this.text(this.header().subtitle));

  constructor() {
    this.routeHeader.set(this.readDeepestHeader());
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe(() => {
        this.override.set(null);
        this.routeHeader.set(this.readDeepestHeader());
      });
  }

  set(header: PageHeader): void {
    this.override.set(header);
  }

  private text(value: BilingualText | undefined): string {
    return value ? this.locale.t(value.en, value.ar) : '';
  }

  private readDeepestHeader(): PageHeader {
    let route = this.route.snapshot;
    let header: PageHeader = {};
    while (route) {
      const title = route.data['title'] as BilingualText | undefined;
      const subtitle = route.data['subtitle'] as BilingualText | undefined;
      if (title || subtitle) header = { title: title ?? header.title, subtitle };
      if (!route.firstChild) break;
      route = route.firstChild;
    }
    return header;
  }
}
