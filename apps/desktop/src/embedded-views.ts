import { app, type WebContents } from 'electron';
import {
  ARTIFACT_PRELOAD,
  guardArtifactView,
  lockArtifactView,
  setUpArtifactViews,
} from './artifact-views.ts';
import type { HostClient } from './host-client.ts';
import {
  guardWebEmbedView,
  isWebEmbed,
  lockWebEmbedView,
  setUpWebEmbedSession,
} from './web-embed-views.ts';

/*
 * The app's windows may hold two kinds of `<webview>`: artifacts and web
 * embeds. This sends each to its own lock as it attaches and its own guard
 * once it runs, and refuses any other.
 */

/**
 * Sets up the artifact and web embed sessions and the guard on every view.
 * Call once the app is ready, before any window opens.
 */
export function setUpEmbeddedViews(client: HostClient): void {
  setUpArtifactViews(client);
  setUpWebEmbedSession();
  // Anything not in the embeds' session gets the stricter artifact guard.
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return;
    if (isWebEmbed(contents)) guardWebEmbedView(contents);
    else guardArtifactView(contents);
  });
}

/** Lets a window attach artifact views and web embeds, and nothing else. */
export function allowEmbeddedViews(contents: WebContents): void {
  contents.on('will-attach-webview', (event, preferences, params) => {
    if (lockArtifactView(preferences, params, ARTIFACT_PRELOAD)) return;
    if (!lockWebEmbedView(preferences, params)) event.preventDefault();
  });
}
