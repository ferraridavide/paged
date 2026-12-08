import type { DocumentModel } from "../types";
import { a4, h, list, p, rule, SERIF } from "./build";

const css = `:scope { --muted: #6b6b67; --rule: #e2e2de; }
.hd-h1 { font: 400 30pt/1.05 ${SERIF}; letter-spacing: -0.02em; margin: 0 0 1.5mm; }
.role { font-size: 12pt; color: var(--muted); margin: 0 0 3mm; }
.contact { font-size: 9pt; color: var(--muted); }
.hd-h2 { font-size: 8.5pt; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); margin: 7mm 0 3mm; }
.hd-h3 { font-size: 11pt; font-weight: 600; margin: 4mm 0 0.5mm; }
.meta { font-size: 9pt; color: var(--muted); margin-bottom: 1.5mm; }
.hd-list { margin-bottom: 2mm; }
`;

export function resumeTemplate(): DocumentModel {
  return {
    version: 1,
    title: "Résumé",
    customCss: css,
    components: [],
    page: a4({ margin: { top: "20mm", right: "22mm", bottom: "20mm", left: "22mm" }, fontSize: "10pt", header: false, footer: false }),
    elements: [
      h(1, "Your Name"),
      p("Product designer", "role"),
      p("your.name@example.com · +39 000 000 0000 · City, Country · yoursite.com", "contact"),
      rule(),
      h(2, "Profile"),
      p(
        "Two or three sentences on what you do best and the kind of work you want next. Lead with results, not adjectives.",
      ),
      h(2, "Experience"),
      h(3, "Senior designer, Company"),
      p("2023 – now · City", "meta"),
      list([
        "What you owned, and what changed because of it, with a number if you have one.",
        "A project you led from start to launch.",
        "Something you built for the team: a process, a system, a hire.",
      ]),
      h(3, "Designer, Previous company"),
      p("2020 – 2023 · City", "meta"),
      list(["The work you're proudest of there.", "A skill you picked up and still use."]),
      h(2, "Education"),
      h(3, "Degree, University"),
      p("2016 – 2020", "meta"),
      h(2, "Skills"),
      p("Interface design · Prototyping · Research · Design systems · HTML and CSS"),
    ],
  };
}
