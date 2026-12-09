import { HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';

const LOOKUPS = '/api/v1/lookups/';
const UPLOADS = '/api/v1/form-engine/uploads';

/**
 * The work item whose form is open. The shared media components download a file by its id alone;
 * this app only serves files through the work item they belong to, so the open form says which.
 */
@Injectable({ providedIn: 'root' })
export class FormFilesContext {
  readonly workItemId = signal<string | null>(null);
}

/** `{workItemId}:{visitId}` or `{workItemId}` — the context a work item's form files carry. */
export function workItemOfContext(contextId: string | null | undefined): string | null {
  const id = contextId?.split(':')[0]?.trim();
  return id ? id : null;
}

/**
 * The management app's shared components (org-scope picker, form renderer, media viewer) call the
 * management API. This app has its own, narrower routes for the same data — read-only lookups and
 * media scoped to a work item — so their requests are pointed there, unchanged otherwise.
 */
export const sharedApiInterceptor: HttpInterceptorFn = (req, next) => {
  const path = req.url;
  if (path.startsWith(LOOKUPS)) {
    return next(req.clone({ url: '/api/operations/lookups/' + path.slice(LOOKUPS.length) }));
  }
  if (path === UPLOADS || path.startsWith(UPLOADS + '/')) {
    const fileId = path.length > UPLOADS.length ? path.slice(UPLOADS.length + 1) : '';
    const fromBody =
      req.body instanceof FormData
        ? workItemOfContext(req.body.get('contextId') as string | null)
        : null;
    const workItemId = fromBody ?? inject(FormFilesContext).workItemId();
    if (workItemId) {
      const base = `/api/operations/tasks/${encodeURIComponent(workItemId)}/files`;
      return next(req.clone({ url: fileId ? `${base}/${fileId}` : base }));
    }
  }
  return next(req);
};
