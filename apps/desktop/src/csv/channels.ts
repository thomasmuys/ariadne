import type { RendererIpc } from '../bridge-ipc.ts';

/** Asks for a CSV file and reads it. */
export const OPEN_CSV_CHANNEL = 'ariadne:csv-open';
/** Asks where to save CSV text, and saves it. */
export const SAVE_CSV_CHANNEL = 'ariadne:csv-save';

/** A CSV file as read: its name without the extension, and its text. */
export interface OpenedCsv {
  name: string;
  text: string;
}

/** What only main does for databases' CSV import and export (#914). */
export interface CsvApi {
  /**
   * Asks for a CSV file and reads it as text; undefined when the user
   * cancelled. Refuses a file too big to import.
   */
  openCsv(): Promise<OpenedCsv | undefined>;
  /**
   * Asks where to save `text`, offering `fileName`, and saves it so a
   * spreadsheet reads it as UTF-8. Resolves to whether it was saved.
   */
  saveCsv(file: { fileName: string; text: string }): Promise<boolean>;
}

export function csvApi(ipc: RendererIpc): CsvApi {
  return {
    openCsv: () =>
      ipc.invoke(OPEN_CSV_CHANNEL) as Promise<OpenedCsv | undefined>,
    saveCsv: (file) => ipc.invoke(SAVE_CSV_CHANNEL, file) as Promise<boolean>,
  };
}
