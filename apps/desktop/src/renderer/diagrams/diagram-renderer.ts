import { MAX_DIAGRAM_LENGTH } from '@ariadne/contracts';
import type { DiagramDrawing } from '@ariadne/editor';
import type { MermaidConfig } from 'mermaid';
import type { DrawAnswer, DrawRequest } from './diagram-frame.ts';

/*
 * Draws Mermaid diagrams for pages, offline. Mermaid runs in a hidden frame
 * of the app's own (diagram-frame.html), loaded the first time a page shows
 * a diagram: it sets inline styles while it measures text, which this
 * window's policy forbids. A drawing is an SVG the page shows as an image,
 * which runs no script and loads nothing. Sources come from agents and
 * pastes too, so Mermaid's strict mode cleans labels, and the length and
 * the number of edges it draws are capped (a diagram can't raise them).
 */

/** Most edges one diagram may draw; each costs layout time. */
const MAX_EDGES = 500;
/** Drawings kept, by theme and source, so pages open without redrawing. */
const KEPT = 64;
/** Most characters of SVG kept, so big diagrams can't fill memory. */
const KEPT_LENGTH = 8_000_000;
/** Longest reason shown for a source Mermaid can't read. */
const MAX_REASON = 600;
/** How long the frame may take to load, and one drawing to draw. */
const DRAW_TIMEOUT_MS = 10_000;

/** A font every computer has, since an image can't use the app's own. */
const FONT = "'Segoe UI', system-ui, -apple-system, sans-serif";

const COULD_NOT_LOAD = 'Diagrams could not load. Restart Ariadne to try again.';
const TOO_SLOW = 'This diagram took too long to draw.';
/** Reasons that are not the source's fault, so it is drawn again next time. */
const TRIED_AGAIN = new Set([COULD_NOT_LOAD, TOO_SLOW]);

let frame: Promise<HTMLIFrameElement> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let drawn = 0;
const kept = new Map<string, DiagramDrawing>();

/** The frame Mermaid draws in, made and loaded once. */
function drawingFrame(): Promise<HTMLIFrameElement> {
  frame ??= new Promise<HTMLIFrameElement>((resolve, reject) => {
    const element = document.createElement('iframe');
    element.className = 'diagram-frame';
    element.title = 'Diagram drawing';
    element.tabIndex = -1;
    element.setAttribute('aria-hidden', 'true');
    // An opaque origin: nothing in the frame can reach this window, and
    // Chromium draws it in a process of its own.
    element.sandbox.add('allow-scripts');
    const failed = () => {
      element.remove();
      reject(new Error('not loaded'));
    };
    const timer = setTimeout(failed, DRAW_TIMEOUT_MS);
    element.addEventListener(
      'load',
      () => {
        clearTimeout(timer);
        resolve(element);
      },
      { once: true },
    );
    element.addEventListener('error', failed, { once: true });
    element.src = 'diagram-frame.html';
    document.body.append(element);
  });
  return frame;
}

/** Drops the frame, so the next drawing starts in a fresh one. */
function dropFrame(element: HTMLIFrameElement): void {
  element.remove();
  frame = undefined;
}

/** Asks the frame to draw; settles with its answer or a timeout. */
async function ask(request: DrawRequest): Promise<DrawAnswer> {
  let element: HTMLIFrameElement;
  try {
    element = await drawingFrame();
  } catch {
    frame = undefined;
    return { id: request.id, error: COULD_NOT_LOAD };
  }
  const target = element.contentWindow;
  if (!target) {
    dropFrame(element);
    return { id: request.id, error: COULD_NOT_LOAD };
  }
  return new Promise<DrawAnswer>((resolve) => {
    const done = (answer: DrawAnswer) => {
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      resolve(answer);
    };
    const listen = (event: MessageEvent<DrawAnswer>) => {
      if (event.source === target && event.data.id === request.id) {
        done(event.data);
      }
    };
    const timer = setTimeout(() => {
      dropFrame(element);
      done({ id: request.id, error: TOO_SLOW });
    }, DRAW_TIMEOUT_MS);
    window.addEventListener('message', listen);
    target.postMessage(request, '*');
  });
}

/** The theme's colours a diagram is drawn in, read from the page. */
export function diagramTheme(): MermaidConfig {
  const style = getComputedStyle(document.documentElement);
  const role = (name: string) => style.getPropertyValue(`--${name}`).trim();
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  return {
    theme: 'base',
    darkMode: dark,
    fontFamily: FONT,
    themeVariables: {
      darkMode: dark,
      fontFamily: FONT,
      fontSize: '14px',
      background: role('surface'),
      mainBkg: role('sunken'),
      primaryColor: role('sunken'),
      primaryTextColor: role('text'),
      primaryBorderColor: role('border'),
      secondaryColor: role('callout-note-bg'),
      tertiaryColor: role('raised'),
      nodeBorder: role('border'),
      lineColor: role('text-2'),
      textColor: role('text'),
      clusterBkg: role('canvas'),
      edgeLabelBackground: role('surface'),
      noteBkgColor: role('callout-warning-bg'),
      noteTextColor: role('text'),
      noteBorderColor: role('border'),
    },
  };
}

/**
 * Draws `source` in the current theme: the SVG to show, or Mermaid's reason
 * it can't. One drawing at a time, since Mermaid measures text in its frame.
 */
export function renderDiagram(source: string): Promise<DiagramDrawing> {
  if (source.length > MAX_DIAGRAM_LENGTH) {
    return Promise.resolve({
      error: `Too long to draw: a diagram holds up to ${MAX_DIAGRAM_LENGTH.toLocaleString('en')} characters.`,
    });
  }
  const theme = diagramTheme();
  const key = `${JSON.stringify(theme)}\n${source}`;
  const known = kept.get(key);
  if (known) return Promise.resolve(known);
  const run = queue.then(() => draw(source, theme));
  queue = run.catch(() => undefined);
  return run.then((drawing) => {
    // A frame that failed may work next time: only answers are kept.
    if ('error' in drawing && TRIED_AGAIN.has(drawing.error)) return drawing;
    keep(key, drawing);
    return drawing;
  });
}

/** Keeps a drawing, dropping the oldest past the count or length kept. */
function keep(key: string, drawing: DiagramDrawing): void {
  kept.delete(key);
  kept.set(key, drawing);
  const size = (d: DiagramDrawing) => ('svg' in d ? d.svg.length : 0);
  let length = 0;
  for (const each of kept.values()) length += size(each);
  for (const [oldest, each] of kept) {
    if (kept.size <= 1 || (kept.size <= KEPT && length <= KEPT_LENGTH)) break;
    kept.delete(oldest);
    length -= size(each);
  }
}

async function draw(
  source: string,
  theme: MermaidConfig,
): Promise<DiagramDrawing> {
  const answer = await ask({
    id: ++drawn,
    source,
    config: {
      ...theme,
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      maxTextSize: MAX_DIAGRAM_LENGTH,
      maxEdges: MAX_EDGES,
      suppressErrorRendering: true,
    },
  });
  return 'svg' in answer
    ? { svg: answer.svg, ...(answer.title ? { title: answer.title } : {}) }
    : { error: reason(answer.error) };
}

/** Mermaid's reason, cut to a readable length. */
function reason(error: string): string {
  const text = error.trim();
  if (!text) return 'This diagram could not be drawn.';
  return text.length > MAX_REASON ? `${text.slice(0, MAX_REASON)}…` : text;
}
