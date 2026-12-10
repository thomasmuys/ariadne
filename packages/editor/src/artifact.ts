import { ARTIFACT_EMBED_NODE, ArtifactId } from '@ariadne/contracts';
import { Node, type Editor } from '@tiptap/core';
import {
  createArtifactFrame,
  type ArtifactFrame,
  type ArtifactInfo,
} from './artifact-frame.ts';

/** What an artifact embed needs from the app. */
export interface ArtifactEmbedOptions {
  /** The artifact as it is now, or undefined once it is deleted. */
  artifact: (id: string) => ArtifactInfo | undefined;
  /** False until artifacts have loaded, so embeds don't look deleted meanwhile. */
  ready: () => boolean;
  /** Lets an artifact reach the web, or takes that back. Without it, no button. */
  setNetwork: ((id: string, network: boolean) => void) | undefined;
}

interface ArtifactEmbedStorage {
  /** Draws every embed again, after artifacts changed. */
  refresh: Set<() => void>;
}

const isId = (id: unknown): id is string => ArtifactId.safeParse(id).success;

/**
 * An artifact (a small HTML page the AI made) running live in a page, in a
 * sandboxed frame. `title` keeps the title it had when embedded, for one
 * that is deleted or not loaded yet.
 */
export const ArtifactEmbed = Node.create<
  ArtifactEmbedOptions,
  ArtifactEmbedStorage
>({
  name: ARTIFACT_EMBED_NODE,
  group: 'block',
  atom: true,
  selectable: true,

  addOptions() {
    return {
      artifact: () => undefined,
      ready: () => true,
      setNetwork: undefined,
    };
  },

  addStorage() {
    return { refresh: new Set() };
  },

  addAttributes() {
    return { artifactId: { default: '' }, title: { default: '' } };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-artifact-embed]',
        getAttrs: (element) => {
          const id = element.getAttribute('data-artifact-embed');
          return isId(id)
            ? { artifactId: id, title: element.textContent.trim() }
            : false;
        },
      },
    ];
  },

  renderHTML({ node }) {
    const id = String(node.attrs.artifactId);
    const title = this.options.artifact(id)?.title ?? String(node.attrs.title);
    return [
      'div',
      { class: 'artifact-embed', 'data-artifact-embed': id },
      title || 'Artifact',
    ];
  },

  renderText({ node }) {
    const id = String(node.attrs.artifactId);
    return `[${this.options.artifact(id)?.title ?? String(node.attrs.title)}]`;
  },

  addNodeView() {
    return ({ node: initial }) => {
      let node = initial;
      const view = artifactView(this.options);
      const draw = () => view.draw(String(node.attrs.artifactId), node.attrs);
      draw();
      this.storage.refresh.add(draw);
      return {
        dom: view.dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          node = next;
          draw();
          return true;
        },
        // The header's buttons are the app's, not the editor's.
        stopEvent: (event) =>
          event.target instanceof HTMLElement &&
          view.head.contains(event.target) &&
          event.target.closest('button') !== null,
        ignoreMutation: () => true,
        destroy: () => this.storage.refresh.delete(draw),
      };
    };
  },
});

/** Draws every artifact embed again, after artifacts changed. */
export function refreshArtifactEmbeds(editor: Editor): void {
  const storage = (
    editor.storage as unknown as Record<
      string,
      ArtifactEmbedStorage | undefined
    >
  )[ARTIFACT_EMBED_NODE];
  for (const draw of storage?.refresh ?? []) draw();
}

/** The parts of one embed: a header with its title and network switch, and the frame. */
function artifactView(options: ArtifactEmbedOptions) {
  const dom = document.createElement('div');
  dom.className = 'artifact-embed';
  dom.contentEditable = 'false';
  const head = document.createElement('div');
  head.className = 'artifact-head';
  const title = document.createElement('span');
  title.className = 'artifact-title';
  const state = document.createElement('span');
  state.className = 'artifact-state';
  head.append(title, state);
  const note = document.createElement('p');
  note.className = 'artifact-note';
  dom.append(head, note);
  let frame: ArtifactFrame | undefined;
  let network: HTMLButtonElement | undefined;
  // Starts it afresh, such as after a link in it went nowhere.
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.className = 'quiet small';
  reload.textContent = 'Reload';
  head.append(reload);

  const networkButton = (id: string, info: ArtifactInfo) => {
    const setNetwork = options.setNetwork;
    if (!setNetwork) return;
    if (!network) {
      network = document.createElement('button');
      network.type = 'button';
      network.className = 'quiet small';
      head.insertBefore(network, reload);
    }
    network.textContent = info.network ? 'Block web' : 'Allow web';
    network.onclick = () => setNetwork(id, !info.network);
  };

  const draw = (id: string, attrs: Record<string, unknown>) => {
    dom.dataset['artifactEmbed'] = id;
    const info = isId(id) ? options.artifact(id) : undefined;
    const stored = typeof attrs.title === 'string' ? attrs.title : '';
    title.textContent = info?.title ?? (stored || 'Artifact');
    const gone = info === undefined && options.ready();
    dom.classList.toggle('missing', gone);
    note.hidden = info !== undefined;
    note.textContent = gone ? 'This artifact was deleted.' : 'Loading…';
    reload.hidden = info === undefined;
    if (!info) {
      state.textContent = '';
      frame?.element.remove();
      frame = undefined;
      network?.remove();
      network = undefined;
      return;
    }
    state.textContent = info.network ? 'Can reach the web' : 'Offline';
    networkButton(id, info);
    if (!frame) {
      frame = createArtifactFrame();
      dom.append(frame.element);
    }
    frame.show(id, info);
    // A new frame: one that went to an error page may not load again.
    reload.onclick = () => {
      frame?.element.remove();
      frame = undefined;
      draw(id, attrs);
    };
  };
  return { dom, head, draw };
}
