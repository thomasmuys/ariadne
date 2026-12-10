import { refreshArtifactEmbeds, type Editor } from '@ariadne/editor';
import type { AriadneBridge } from '../../ipc.ts';
import { createArtifactDialog } from './artifact-dialog.ts';
import { ArtifactList } from './artifact-list.ts';

/** Most times the list is fetched while changes keep landing. */
const MAX_LOADS = 3;

export interface ArtifactsOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** The editors whose embeds follow changes to artifacts. */
  editors(): (Editor | undefined)[];
  run(work: Promise<unknown>): void;
  onError(error: unknown): void;
}

export interface Artifacts {
  /** Shows an artifact running, in a dialog. */
  open(id: string): void;
  /** Loads the list again on each new connection. */
  setConnected(connected: boolean): void;
  /** What page editors need to show embedded artifacts. */
  readonly editorOptions: {
    artifact(id: string): ReturnType<ArtifactList['get']>;
    artifactsReady(): boolean;
    setArtifactNetwork(id: string, network: boolean): void;
  };
}

/**
 * Artifacts in the main window: the list that embeds in pages and the
 * artifact dialog show, kept current from host events, and the switch that
 * lets one reach the web.
 */
export function createArtifacts({
  api,
  editors,
  run,
  onError,
}: ArtifactsOptions): Artifacts {
  const list = new ArtifactList();
  const dialog = createArtifactDialog({
    artifact: (id) => list.get(id),
    setNetwork,
  });
  document.body.append(dialog.element);

  function redraw(): void {
    for (const editor of editors()) {
      if (editor) refreshArtifactEmbeds(editor);
    }
    dialog.refresh();
  }

  async function load(): Promise<void> {
    // A list asked for before a pushed change is older than it: ask again,
    // a few times at most; the pushed changes are kept either way.
    for (let tries = 0; tries < MAX_LOADS; tries++) {
      const askedAt = list.version;
      const fetched = await api.call('artifacts.list');
      if (list.take(fetched, askedAt)) break;
      if (tries === MAX_LOADS - 1) list.merge(fetched);
    }
    redraw();
  }

  function setNetwork(id: string, network: boolean): void {
    api.call('artifacts.setNetwork', { id, network }).then((artifact) => {
      list.put(artifact);
      redraw();
    }, onError);
  }

  api.onHostEvent((event) => {
    if (event.event === 'artifacts.changed') {
      list.put(event.data.artifact);
      redraw();
    } else if (event.event === 'artifacts.deleted') {
      list.remove(event.data.id);
      redraw();
    }
  });

  let connected = false;
  return {
    open: (id) => dialog.show(id),
    setConnected(value) {
      if (value && !connected) run(load());
      connected = value;
    },
    editorOptions: {
      artifact: (id) => list.get(id),
      artifactsReady: () => list.ready,
      setArtifactNetwork: setNetwork,
    },
  };
}
