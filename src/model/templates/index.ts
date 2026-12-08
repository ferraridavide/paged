/**
 * What the Library offers to start from. Each makes a fresh document (new
 * element ids every time); the blank document comes first, as "New document".
 */
import { blankDocument } from "../blank";
import { sampleDocument } from "../sample";
import type { DocumentModel } from "../types";
import { letterTemplate } from "./letter";
import { reportTemplate } from "./report";
import { resumeTemplate } from "./resume";

export interface Template {
  id: string;
  title: string;
  description: string;
  create: () => DocumentModel;
  /**
   * A picture of page 1, for templates whose first page the Library can't
   * draw itself (custom components need compiling first). Others are drawn
   * from the template. public/templates/sample.jpg was drawn by
   * renderPageImage from the sample open in the editor: redraw it when the
   * sample's cover changes.
   */
  preview?: string;
}

export const BLANK: Template = { id: "blank", title: "New document", description: "A blank A4 page", create: blankDocument };

export const TEMPLATES: Template[] = [
  { id: "report", title: "Report", description: "Title, summary, figures", create: reportTemplate },
  { id: "letter", title: "Letter", description: "Addresses, date, signature", create: letterTemplate },
  { id: "resume", title: "Résumé", description: "One page, plain sections", create: resumeTemplate },
  {
    id: "sample",
    title: "Sample document",
    description: "Fifteen dares",
    create: sampleDocument,
    preview: `${import.meta.env.BASE_URL}templates/sample.jpg`,
  },
];
