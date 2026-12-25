import * as Sentry from '@sentry/node';
import type { ErrorEvent, ExhaustiveDataCollection } from '@sentry/node';
import { scrubText, scrubUrl } from '@nova/shared';
import { env } from '../config/env';

/** Turns on error tracking for this process. Does nothing without SENTRY_DSN. Call it before the app is created. */
export function startErrorTracking(service: 'api' | 'worker', overrides: Partial<Sentry.NodeOptions> = {}) {
  const e = env();
  if (!e.SENTRY_DSN) return;
  Sentry.init({
    dsn: e.SENTRY_DSN,
    environment: e.SENTRY_ENVIRONMENT,
    release: process.env.RAILWAY_GIT_COMMIT_SHA,
    initialScope: { tags: { service } },
    // Errors only, and none of the request: Sentry collects bodies, cookies and query values unless told not to,
    // and ours hold clients' names and phone numbers.
    dataCollection: NOTHING_PERSONAL,
    maxBreadcrumbs: 0,
    beforeSend: scrubEvent,
    // No usage counts either. And keep Node's own rule: an unhandled rejection stops the process, and Railway starts it again.
    integrations: (defaults) => [
      ...defaults.filter((i) => i.name !== 'OnUnhandledRejection' && i.name !== 'ProcessSession'),
      Sentry.onUnhandledRejectionIntegration({ mode: 'strict' }),
    ],
    ...overrides,
  });
}

const NOTHING_PERSONAL = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 5,
} satisfies Partial<ExhaustiveDataCollection>;

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.message) event.message = scrubText(event.message);
  for (const x of event.exception?.values ?? []) if (x.value) x.value = scrubText(x.value);
  if (event.request)
    event.request = { method: event.request.method, url: event.request.url && scrubUrl(event.request.url) };
  return event;
}

/** Reports an error that was caught, so it would otherwise only be a log line. Use ids in the context, never names or phones. */
export function reportError(
  error: unknown,
  context: Record<string, string | number | null | undefined> = {},
) {
  const tags = Object.fromEntries(Object.entries(context).filter(([, v]) => v !== null && v !== undefined));
  Sentry.captureException(error, { tags: tags as Record<string, string | number> });
}
