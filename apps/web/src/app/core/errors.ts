import { ErrorHandler, Injectable } from '@angular/core';
import { scrubText, scrubUrl } from '@nova/shared';
import { ApiError } from './api';
import { partFailed } from './new-version';

/** Served by Caddy from the web service's variables. Empty or missing means error tracking is off. */
interface ErrorConfig {
  sentryDsn?: string;
  environment?: string;
  release?: string;
}

type Report = (error: unknown) => void;

/** Loads the reporter after the page, and only when it is switched on. */
async function load(): Promise<Report> {
  const off: Report = () => undefined;
  try {
    const res = await fetch('/config.json');
    // The development server has no such file and answers with the page instead.
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return off;
    const c = (await res.json()) as ErrorConfig;
    if (!c.sentryDsn) return off;
    const Sentry = await import('./sentry');
    Sentry.init({
      dsn: c.sentryDsn,
      environment: c.environment || undefined,
      release: c.release || undefined,
      initialScope: { tags: { service: 'web' } },
      // Nothing of the person or the client: pages and requests carry names and phone numbers.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        stackFrameVariables: false,
      },
      maxBreadcrumbs: 0,
      // Angular hands every uncaught error to the handler below, so Sentry's own listeners would only repeat them.
      integrations: (defaults) =>
        defaults.filter((i) => i.name !== 'GlobalHandlers' && i.name !== 'BrowserApiErrors'),
      beforeSend(event) {
        for (const x of event.exception?.values ?? []) if (x.value) x.value = scrubText(x.value);
        if (event.message) event.message = scrubText(event.message);
        if (event.request) event.request = { url: event.request.url && scrubUrl(event.request.url) };
        return event;
      },
    });
    return (error) => void Sentry.captureException(error);
  } catch {
    return off;
  }
}

/** Uncaught errors go to the console as before, and to error tracking. */
@Injectable()
export class AppErrorHandler implements ErrorHandler {
  private readonly report = load();

  handleError(error: unknown) {
    console.error(error);
    // The API reports its own failures, and a refusal or a lost connection is not a fault in the app.
    if (cause(error) instanceof ApiError) return;
    // An open tab after an update. NewVersion deals with it, and reports a file that is really missing.
    if (partFailed(cause(error))) return;
    void this.report.then((send) => send(cause(error)));
  }
}

/** An unhandled promise arrives wrapped by the browser; the real error is inside. */
function cause(error: unknown): unknown {
  return (error as { rejection?: unknown } | null)?.rejection ?? error;
}
