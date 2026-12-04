import { describe, expect, it } from "vitest";
import { reportSections } from "../../supabase/functions/_shared/filingText";
const body = (w: string) => (w + " text. ").repeat(400);
describe("reading business, risks and MD&A beyond the 10-K", () => {
  it("20-F (foreign filer)", () => {
    const t = `\nItem 3. Key Information\nA. Selected data\n\nD. Risk Factors\n${body("risk")}\nItem 4. Information on the Company\n${body("business")}\nItem 4A. Unresolved Staff Comments\nNone\nItem 5. Operating and Financial Review and Prospects\n${body("mdna")}\nItem 6. Directors, Senior Management\n`;
    const s = reportSections(t, "20-F");
    expect(s.risks).toMatch(/^D\. Risk Factors/); expect(s.risks).not.toMatch(/business text/);
    expect(s.business).toMatch(/business text/); expect(s.mdna).toMatch(/mdna text/); expect(s.mdna).not.toMatch(/Directors/);
  });
  it("IPO prospectus (no annual report yet)", () => {
    const t = `\nPROSPECTUS SUMMARY\nshort\nRISK FACTORS\n${body("risk")}\nUSE OF PROCEEDS\nx\nMANAGEMENT'S DISCUSSION AND ANALYSIS OF FINANCIAL CONDITION AND RESULTS OF OPERATIONS\n${body("mdna")}\nBUSINESS\n${body("business")}\nMANAGEMENT\npeople\n`;
    const s = reportSections(t, "424B4");
    expect(s.risks).toMatch(/risk text/); expect(s.risks).not.toMatch(/USE OF PROCEEDS/);
    expect(s.mdna).toMatch(/mdna text/); expect(s.business).toMatch(/business text/); expect(s.business).not.toMatch(/people/);
  });
});
