import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { catchError, map, of, tap } from 'rxjs';

export type Tone = 'blue' | 'green' | 'amber' | 'red' | 'slate' | 'violet';

/** Which kind of value an entry describes; the API sets it, so one code can read differently per place. */
export type StatusFamily = 'work' | 'map' | 'taskTypeVisit' | 'assignment';

/** One engine status as the API describes it: labels, colour and open/closed flags. */
export interface EngineStatus {
  family: StatusFamily;
  code: string;
  nameEn: string;
  nameAr: string;
  tone: Tone;
  /** A task still waiting for a person. */
  isOpen: boolean;
  /** The status never changes again. */
  isTerminal: boolean;
  /** A terminal status that finished the work. */
  isSuccess: boolean;
  order: number;
}

let catalog: EngineStatus[] = [];

/** Replaces the catalog. The app loads it once at start; specs seed it directly. */
export function setStatusCatalog(items: readonly EngineStatus[]): void {
  catalog = [...items].sort((a, b) => a.order - b.order);
}

/** The catalog entry of a code, or undefined when the API sent none (the code is then shown as it is). */
export function statusEntry(family: StatusFamily, code: string): EngineStatus | undefined {
  return catalog.find((s) => s.family === family && s.code === code);
}

/** Every entry of a family in the API's order, for legends and filters. */
export function statusEntries(family: StatusFamily): EngineStatus[] {
  return catalog.filter((s) => s.family === family);
}

/** Loads the engine status catalog from the operations API. A failure leaves raw codes on screen. */
@Injectable({ providedIn: 'root' })
export class StatusCatalogService {
  private readonly http = inject(HttpClient);

  load() {
    return this.http.get<EngineStatus[]>('/api/operations/lookups/engine-statuses').pipe(
      tap((items) => setStatusCatalog(items)),
      map(() => undefined),
      catchError(() => of(undefined)),
    );
  }
}
