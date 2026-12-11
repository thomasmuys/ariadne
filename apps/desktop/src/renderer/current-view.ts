/** Where the window is: the view in the page's place, or a page. */
export function currentView(doc: Document = document): string {
  return doc.querySelector('main')?.dataset.view ?? 'page';
}
