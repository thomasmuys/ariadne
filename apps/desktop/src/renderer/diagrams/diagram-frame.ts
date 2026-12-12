/*
 * The script of the hidden frame that draws diagrams (diagram-frame.html),
 * bundled with Mermaid as `diagram-frame.js` (build.mjs). The window loads
 * the frame only when a page first shows a diagram, so the app starts
 * without Mermaid's megabytes. It takes one source at a time from the
 * window and answers with the SVG or Mermaid's reason.
 */
import mermaid, { type MermaidConfig } from 'mermaid';
import { sized, type SizedSvg } from './svg-size.ts';

/** What the window asks the frame to draw. */
export interface DrawRequest {
  id: number;
  source: string;
  config: MermaidConfig;
}

/** What the frame answers. */
export type DrawAnswer =
  ({ id: number } & SizedSvg) | { id: number; error: string };

let configured = '';

async function draw({ id, source, config }: DrawRequest): Promise<DrawAnswer> {
  const settings = JSON.stringify(config);
  if (settings !== configured) {
    mermaid.initialize(config);
    configured = settings;
  }
  const element = `diagram-${id}`;
  try {
    await mermaid.parse(source);
    const { svg } = await mermaid.render(element, source);
    const drawn = sized(svg);
    return drawn
      ? { id, ...drawn }
      : { id, error: 'This diagram could not be drawn.' };
  } catch (error) {
    return {
      id,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    // What Mermaid left in the frame to measure with.
    document.getElementById(element)?.remove();
    document.getElementById(`d${element}`)?.remove();
  }
}

window.addEventListener('message', (event: MessageEvent<DrawRequest>) => {
  // Only the window that holds the frame may ask.
  if (event.source !== window.parent) return;
  const { data } = event;
  if (typeof data.id !== 'number' || typeof data.source !== 'string') return;
  void draw(data).then((answer) => window.parent.postMessage(answer, '*'));
});
