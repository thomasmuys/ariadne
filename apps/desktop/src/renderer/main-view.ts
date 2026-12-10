/** A view that takes the page's place in the main area (runs, chat, browser). */
export interface MainAreaView<T> {
  readonly visible: boolean;
  show(target?: T): void | Promise<void>;
  hide(): void;
}

export interface MainViewOptions<T> {
  /** The `data-view` the main area gets while the view shows. */
  name: string;
  main: HTMLElement;
  /** The sidebar row that opens the view and shows it pressed. */
  button: HTMLButtonElement;
  view: MainAreaView<T>;
  /** Leaves whatever else shows for the page; the view then takes its place. */
  showPages(): void;
  /** Hides what may not stay open beside the view, such as comments. */
  beforeShow(): void;
  /** For views that need the host: whether it is connected now. */
  connected?(): boolean;
  run(work: Promise<unknown>): void;
}

/**
 * Switching one main-area view in and out: the `data-view` the stylesheets
 * hide the page by, the sidebar row's pressed state, and its click.
 */
export function createMainView<T>(options: MainViewOptions<T>): {
  show(target?: T): void;
  hide(): void;
} {
  const { name, main, button, view, connected } = options;

  function show(target?: T): void {
    if (connected && !connected()) return;
    options.showPages();
    options.beforeShow();
    main.dataset.view = name;
    button.setAttribute('aria-pressed', 'true');
    const shown = view.show(target);
    if (shown) options.run(shown);
  }

  function hide(): void {
    if (!view.visible) return;
    view.hide();
    if (main.dataset.view === name) delete main.dataset.view;
    button.setAttribute('aria-pressed', 'false');
    if (connected) button.disabled = !connected();
  }

  button.addEventListener('click', () => {
    if (view.visible) options.showPages();
    else show();
  });
  return { show, hide };
}
