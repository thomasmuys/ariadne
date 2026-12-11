import { IMAGE_TYPES } from '@ariadne/contracts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { NoteCapture } from './notes.ts';

const isImageType = (type: string) =>
  (IMAGE_TYPES as readonly string[]).includes(type);

/** Quick capture and Home's capture box: notes to any page or project. */
export function captureFeature({
  db,
  workspace: { pages, projects, files, linkPreviewer },
}: HostContext): HostFeature<'capture.note'> {
  const notes = new NoteCapture({
    db,
    pages,
    hasProject: (id) => projects.list().some((project) => project.id === id),
    isPicture: (id) => {
      const file = files.info(id);
      return file !== undefined && isImageType(file.type);
    },
    preview: (url) => linkPreviewer.preview(url),
  });
  return { handlers: { 'capture.note': (note) => notes.add(note) } };
}
