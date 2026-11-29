import { Document, parseDocument } from "yaml";

/** A markdown note split into a YAML Document (keeps order/comments of unknown keys) and body. */
export interface Note {
  doc: Document;
  body: string;
}

const OPEN = /^---[ \t]*\r?\n/;
const CLOSE = /^---[ \t]*$/m;

export function parseNote(text: string): Note {
  const open = OPEN.exec(text);
  if (!open) return { doc: new Document({}), body: text };
  const rest = text.slice(open[0].length);
  const close = CLOSE.exec(rest);
  if (!close) return { doc: new Document({}), body: text };
  const yamlText = rest.slice(0, close.index);
  let body = rest.slice(close.index + close[0].length);
  body = body.replace(/^\r?\n/, "");
  const doc = parseDocument(yamlText);
  if (doc.errors.length) throw new Error(`Invalid frontmatter: ${doc.errors[0]!.message}`);
  // Empty frontmatter has null contents; Document.set() creates the map on first write.
  return { doc, body };
}

export function noteData(note: Note): Record<string, unknown> {
  const js = note.doc.toJS() as unknown;
  return js && typeof js === "object" && !Array.isArray(js) ? (js as Record<string, unknown>) : {};
}

/** Sets fields in place; `undefined` values are ignored, `null` writes an empty property. */
export function setFields(note: Note, fields: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) note.doc.set(key, value);
  }
}

export function newNote(fields: Record<string, unknown>, body = ""): Note {
  const note: Note = { doc: new Document({}), body };
  setFields(note, fields);
  return note;
}

export function stringifyNote(note: Note): string {
  const yaml = note.doc.toString({ lineWidth: 0 });
  return `---\n${yaml}---\n${note.body}`;
}
