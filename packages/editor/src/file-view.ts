import { fileKind, sizeLabel, type FileId } from '@ariadne/contracts';

/** A file block's stored file, as its view shows it. */
export interface FileShown {
  id: FileId;
  src: string;
  name: string;
  type: string;
  size: number;
}

/** What one file block on screen needs from the app. */
export interface FileViewOptions {
  /** Opens the file with the computer's own app. Without it, no button. */
  openFile: ((file: { id: FileId; name: string }) => void) | undefined;
}

/** "PDF", "Audio", "Video", or the name's extension ("ZIP") for the rest. */
export function fileTypeLabel(file: Pick<FileShown, 'name' | 'type'>): string {
  switch (fileKind(file.type)) {
    case 'pdf':
      return 'PDF';
    case 'audio':
      return 'Audio';
    case 'video':
      return 'Video';
    case 'image':
      return 'Image';
    case 'other': {
      const dot = file.name.lastIndexOf('.');
      const extension = dot > 0 ? file.name.slice(dot + 1) : '';
      return /^[\p{L}\p{N}]{1,8}$/u.test(extension)
        ? extension.toUpperCase()
        : 'File';
    }
  }
}

/**
 * The player or reader for a file a page shows inline, if any. The type
 * comes from the page, which anyone can write, so it only picks the player:
 * the app serves each file as what its bytes are, and never serves one it
 * does not recognise.
 */
function createBody(file: FileShown): HTMLElement | undefined {
  switch (fileKind(file.type)) {
    case 'pdf': {
      // Chromium's own PDF viewer, with its pages, zoom and search: pages
      // across the width, thumbnails one click away (☰), not open beside.
      const frame = document.createElement('iframe');
      frame.className = 'file-block-pdf';
      frame.src = `${file.src}#navpanes=0&view=FitH`;
      frame.title = file.name;
      return frame;
    }
    case 'audio':
    case 'video': {
      const player = document.createElement(
        fileKind(file.type) === 'audio' ? 'audio' : 'video',
      );
      player.className = 'file-block-player';
      player.controls = true;
      // Only the length and first frame until the user presses play.
      player.preload = 'metadata';
      player.src = file.src;
      player.setAttribute('aria-label', file.name);
      return player;
    }
    default:
      return undefined;
  }
}

/**
 * One file block: a head with the file's name, type and size and an Open
 * button, above the file itself when a page can show it (a PDF to scroll,
 * a clip to play). Anything else is just the head, as a card.
 */
export function createFileView(
  file: FileShown | undefined,
  options: FileViewOptions,
) {
  const dom = document.createElement('div');
  dom.className = 'file-block';
  dom.contentEditable = 'false';
  if (!file) {
    dom.classList.add('missing');
    dom.textContent = 'A file that is not stored in Ariadne';
    return { dom, update: () => {} };
  }
  dom.dataset.kind = fileKind(file.type);
  const head = document.createElement('div');
  head.className = 'file-block-head';
  const name = document.createElement('span');
  name.className = 'file-block-name';
  const details = document.createElement('span');
  details.className = 'file-block-details';
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'quiet small';
  open.textContent = 'Open';
  open.hidden = !options.openFile;
  // Together, so they wrap below the name as one in a narrow page.
  const actions = document.createElement('span');
  actions.className = 'file-block-actions';
  actions.append(details, open);
  head.append(name, actions);
  dom.append(head);
  const body = createBody(file);
  if (body) dom.append(body);

  let shown = file;
  function draw(): void {
    name.textContent = shown.name;
    const size = shown.size > 0 ? ` · ${sizeLabel(shown.size)}` : '';
    details.textContent = `${fileTypeLabel(shown)}${size}`;
    // With two files on a page, each button says which one it opens.
    open.setAttribute('aria-label', `Open, ${shown.name}`);
  }
  open.addEventListener('click', () =>
    options.openFile?.({ id: shown.id, name: shown.name }),
  );
  draw();

  return {
    dom,
    /** Shows a changed name or size; a new file gets a new view instead. */
    update(next: FileShown): void {
      shown = next;
      draw();
    },
  };
}
