import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withViewTransitions } from '@angular/router';
import { appRoutes } from './app.routes';
import { Session } from './core/session';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // spartan/ui overlays: keep CDK's classic overlay container so lists sit above fixed headers.
    { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
    // Pages cross-fade when the route changes (browsers without view transitions just switch).
    provideRouter(appRoutes, withComponentInputBinding(), withViewTransitions({ skipInitialTransition: true })),
    // Know who is signed in before the first route is decided.
    provideAppInitializer(() => inject(Session).load()),
  ],
};
