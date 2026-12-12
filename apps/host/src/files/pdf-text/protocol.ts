/** What the host asks the PDF reader: the text of a PDF's pages. */
export interface PdfAsk {
  bytes: Uint8Array;
  /** Stops reading past this much text. */
  maxChars: number;
  /** Stops reading past this many pages. */
  maxPages: number;
}

/** The PDF's text, page by page, or why it could not be read. */
export type PdfAnswer =
  | { text: string; pages: number; read: number; cut: boolean }
  | { error: 'encrypted' | 'unreadable' | 'empty' };
