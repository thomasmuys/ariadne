import type { WebContents } from 'electron';
import { withTimeout } from '../with-timeout.ts';
import { webUrl } from './address.ts';

/** What Chromium answers when the user closes the print dialog. */
const CANCELLED = 'Print job canceled';
/** How long a page may take to become a PDF; a hung page never answers. */
export const PDF_TIMEOUT_MS = 60_000;
/** Countries that print on Letter paper; the rest of the world uses A4. */
const LETTER_COUNTRIES = new Set([
  'US',
  'CA',
  'MX',
  'PR',
  'PH',
  'CL',
  'CO',
  'VE',
  'CR',
  'GT',
]);

/** Paper for a saved PDF, from the computer's country (`US`, `BE`). */
export function pdfPageSize(country: string): 'Letter' | 'A4' {
  return LETTER_COUNTRIES.has(country.toUpperCase()) ? 'Letter' : 'A4';
}

/**
 * A PDF's file name from the page: its title, else its site, else
 * `page`, ending in `.pdf` once. `safeFileName` makes it safe on disk.
 */
export function pdfName(title: string, url: string): string {
  const site = webUrl(url) ? new URL(url).hostname : '';
  const shown = title.trim() && title.trim() !== url ? title.trim() : site;
  const stem = (shown || 'page').replace(/\.pdf$/i, '');
  return `${stem}.pdf`;
}

/** Opens the system's print dialog for a page (Ctrl+P, Print…). */
export function printPage(contents: WebContents): void {
  contents.print({ printBackground: true }, (printed, reason) => {
    if (!printed && reason !== CANCELLED) {
      console.warn('Could not print the page', reason);
    }
  });
}

/** Saves a file the app makes, as `DownloadService.save` does. */
export type SaveFile = (
  name: string,
  make: () => Promise<Uint8Array>,
) => Promise<void>;

/**
 * Saves a page as a PDF in the downloads folder, named after its title,
 * on the paper the computer's country uses. It shows in Downloads.
 */
export function savePageAsPdf(
  contents: WebContents,
  save: SaveFile,
  country: string,
): Promise<void> {
  const name = pdfName(contents.getTitle(), contents.getURL());
  return save(name, async () => {
    if (contents.isDestroyed()) throw new Error('The tab closed.');
    const pdf = await withTimeout(
      contents.printToPDF({
        pageSize: pdfPageSize(country),
        printBackground: true,
        generateDocumentOutline: true,
      }),
      PDF_TIMEOUT_MS,
    );
    if (!pdf) throw new Error('The page took too long.');
    return pdf;
  });
}

export interface PdfSaverOptions {
  /** Whether a page is in one of the user's own tabs, not an agent's. */
  isUsersTab(contents: WebContents): boolean;
  save: SaveFile;
  /** The computer's country (`app.getLocaleCountryCode`), for the paper. */
  country(): string;
}

/**
 * Save as PDF for the user's tabs: agents' tabs may not download, a PDF
 * included. A tab saves one PDF at a time, since Chromium refuses a second
 * print job on a page while one runs.
 */
export function pdfSaver(
  options: PdfSaverOptions,
): (contents: WebContents) => void {
  const saving = new WeakSet<WebContents>();
  return (contents) => {
    if (saving.has(contents) || !options.isUsersTab(contents)) return;
    saving.add(contents);
    savePageAsPdf(contents, options.save, options.country())
      .catch((error: unknown) => console.warn('Could not save the PDF', error))
      .finally(() => saving.delete(contents));
  };
}
