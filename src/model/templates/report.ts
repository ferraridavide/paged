import type { DocumentModel } from "../types";
import { a4, el, h, list, p, rule, SERIF, zone } from "./build";

const css = `:scope { --muted: #6b6b67; --rule: #e2e2de; }
.hd-h1 { font: 400 32pt/1.05 ${SERIF}; letter-spacing: -0.02em; margin: 0 0 5mm; text-wrap: balance; }
.hd-h2 { font-size: 13pt; font-weight: 600; letter-spacing: -0.01em; margin: 9mm 0 2.5mm; }
.kicker { font-size: 8.5pt; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); margin: 0 0 3mm; }
.lead { font-size: 13pt; line-height: 1.45; color: var(--muted); text-wrap: pretty; }
.hd-table th { background: none; font-size: 8.5pt; font-weight: 600; color: var(--muted); }
.hd-table th, .hd-table td { border: 0; border-bottom: 0.3mm solid var(--rule); padding: 2mm 0; }
.figures td:not(:first-child), .figures th:not(:first-child) { text-align: right; font-variant-numeric: tabular-nums; }
.running { font-size: 8pt; color: var(--muted); }
`;

export function reportTemplate(): DocumentModel {
  return {
    version: 1,
    title: "Quarterly report",
    customCss: css,
    components: [],
    page: a4({ firstPageDifferent: true }),
    elements: [
      zone(el("running-text", { left: "{title}", center: "", right: "{page} / {pages}" }, ["running"]), "footer"),
      p("Quarterly report · Q3 2026", "kicker"),
      h(1, "A steady quarter, and what comes next"),
      p(
        "Revenue grew in every region while costs held flat. This report sums up the numbers, the three changes behind them and the plan for the next quarter.",
        "lead",
      ),
      rule(),
      h(2, "Summary"),
      p(
        "Write the two or three sentences a busy reader should leave with. State the result first, then the reason for it, then what you are asking for.",
      ),
      el(
        "table",
        {
          rows: [
            ["Region", "Q2", "Q3", "Change"],
            ["North", "1.20 M", "1.34 M", "+12%"],
            ["South", "0.86 M", "0.91 M", "+6%"],
            ["East", "0.64 M", "0.75 M", "+17%"],
            ["Total", "2.70 M", "3.00 M", "+11%"],
          ],
          headerRow: true,
          striped: false,
          borderColor: "",
          headerBackground: "",
        },
        ["figures"],
      ),
      h(2, "What changed"),
      list([
        "A shorter onboarding, which brought first orders forward by a week.",
        "Annual plans for larger customers, now a third of new revenue.",
        "One support queue instead of three, with answers inside a day.",
      ]),
      h(2, "Next quarter"),
      p(
        "Describe the plan: what you will do, how you will know it worked, and what could get in the way. Keep each point to a sentence or two.",
      ),
      el("page-break", {}),
      h(2, "Appendix"),
      p("Supporting detail, method notes and sources go here."),
    ],
  };
}
