import type { DocumentModel } from "../types";
import { a4, el, p, SERIF, zone } from "./build";

const css = `:scope { --muted: #6b6b67; }
.sender { font-size: 9pt; line-height: 1.45; color: var(--muted); text-align: right; margin-bottom: 18mm; }
.recipient { line-height: 1.45; margin-bottom: 12mm; }
.date { color: var(--muted); margin-bottom: 10mm; }
.subject { font-weight: 600; margin-bottom: 6mm; }
.signature { margin-top: 10mm; }
.name { font: 400 15pt/1.2 ${SERIF}; margin: 14mm 0 0; }
.footer { font-size: 8pt; color: var(--muted); }
`;

export function letterTemplate(): DocumentModel {
  return {
    version: 1,
    title: "Letter",
    customCss: css,
    components: [],
    page: a4({ margin: { top: "24mm", right: "25mm", bottom: "24mm", left: "25mm" }, fontFamily: SERIF, fontSize: "11pt" }),
    elements: [
      zone(el("running-text", { left: "Your Name · your.name@example.com · +39 000 000 0000", center: "", right: "" }, ["footer"]), "footer"),
      p("Your Name\nStreet and number\nPostcode, City", "sender"),
      p("Recipient Name\nCompany\nStreet and number\nPostcode, City", "recipient"),
      p("8 December 2026", "date"),
      p("Subject: what this letter is about", "subject"),
      p("Dear Recipient,"),
      p(
        "Open with the reason you are writing, in one or two sentences. The reader should know what you want from them before the end of this paragraph.",
      ),
      p(
        "Use the middle to give what they need to agree: the facts, the context and anything that has changed since you last spoke. One idea to a paragraph.",
      ),
      p("Close with the next step, and when you will follow up."),
      p("Kind regards,", "signature"),
      p("Your Name", "name"),
    ],
  };
}
