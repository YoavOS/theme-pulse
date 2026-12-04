// Reading SEC filings as text: HTML → plain text, the main 10-K sections, and risk-factor headings
// (to see which risks are new or gone since last year). Pure functions, testable without the network.

const ENT: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", bull: "•", hellip: "…", reg: "®", trade: "™", copy: "©" };

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:#(x[0-9a-f]+|\d+)|([a-z][a-z0-9]*));/gi, (entity, numeric: string | undefined, named: string | undefined) => {
    if (numeric) {
      const code = /^x/i.test(numeric) ? Number.parseInt(numeric.slice(1), 16) : Number(numeric);
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code) : "\uFFFD";
    }
    const key = named?.toLowerCase() ?? "";
    return Object.prototype.hasOwnProperty.call(ENT, key) ? ENT[key] : entity;
  });
}

export function htmlToText(html: string): string {
  const text = html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<ix:header[\s\S]*?<\/ix:header>/gi, " ")             // inline-XBRL hidden facts
    .replace(/<div[^>]*display:\s*none[\s\S]*?<\/div>/gi, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6]|\/table)[^>]*>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " \t ")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(text)
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The 10-K's Item 1 (Business), 1A (Risk factors) and 7 (Management's discussion). The table of contents
 * lists the same headings, so for each item the occurrence followed by the most text before the next item wins.
 */
export function tenKSections(text: string): { business: string; risks: string; mdna: string } {
  const heads: { key: string; re: RegExp }[] = [
    { key: "1", re: /\n\s*item\s*1\s*[.:—–-]?\s*business\b/gi },
    { key: "1a", re: /\n\s*item\s*1a\s*[.:—–-]?\s*risk\s+factors\b/gi },
    { key: "1b", re: /\n\s*item\s*1b\s*[.:—–-]?\s*unresolved/gi },
    { key: "1c", re: /\n\s*item\s*1c\s*[.:—–-]?\s*cybersecurity/gi },
    { key: "2", re: /\n\s*item\s*2\s*[.:—–-]?\s*properties\b/gi },
    { key: "7", re: /\n\s*item\s*7\s*[.:—–-]?\s*management['’]?s\s+discussion/gi },
    { key: "7a", re: /\n\s*item\s*7a\s*[.:—–-]?\s*quantitative/gi },
    { key: "8", re: /\n\s*item\s*8\s*[.:—–-]?\s*financial\s+statements/gi },
  ];
  const hits: { key: string; at: number }[] = [];
  for (const h of heads) for (const m of text.matchAll(h.re)) hits.push({ key: h.key, at: m.index ?? 0 });
  hits.sort((a, b) => a.at - b.at);
  const section = (key: string, ends: string[]) => {
    let best = "";
    for (const h of hits.filter((x) => x.key === key)) {
      // ends at the next item heading of any kind (in the table of contents that's the very next line)
      const next = hits.find((x) => x.at > h.at && x.key !== key) ?? hits.find((x) => x.at > h.at && ends.includes(x.key));
      const body = text.slice(h.at, next ? next.at : Math.min(text.length, h.at + 400_000)).trim();
      if (body.length > best.length) best = body;
    }
    return best;
  };
  return {
    business: section("1", ["1a", "1b", "1c", "2"]),
    risks: section("1a", ["1b", "1c", "2"]),
    mdna: section("7", ["7a", "8"]),
  };
}

/** Risk-factor headings: short standalone paragraphs that read like a sentence-long title. */
export function riskHeadings(risks: string): string[] {
  const out: string[] = [];
  for (const p of risks.split(/\n+/).map((x) => x.trim())) {
    if (p.length < 40 || p.length > 400) continue;
    if (!/^[A-Z“"(]/.test(p)) continue;
    if (/^item\s*1a/i.test(p)) continue;
    const words = p.split(/\s+/).length;
    // headings are one sentence; body paragraphs are longer and have several sentences
    if (words > 70 || (p.match(/[.;]\s+[A-Z]/g) ?? []).length > 1) continue;
    if (!/\b(may|could|might|would|risk|risks|depend|subject|adversely|harm|affect|fail|unable|exposed|uncertain)\b/i.test(p)) continue;
    out.push(p.replace(/\s+/g, " "));
  }
  return [...new Set(out)];
}

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 3));
function similar(a: string, b: string): number {
  const A = words(a), B = words(b);
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / Math.max(1, Math.min(A.size, B.size));
}

/** Which risk headings are new this year and which were dropped (fuzzy match: rewording isn't "new"). */
export function diffRisks(now: string[], before: string[]): { added: string[]; removed: string[] } {
  const added = now.filter((h) => !before.some((b) => similar(h, b) >= 0.6));
  const removed = before.filter((b) => !now.some((h) => similar(h, b) >= 0.6));
  return { added, removed };
}

/** Trim a long section to its first `n` characters at a paragraph break. */
export function clipText(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = s.lastIndexOf("\n", n);
  return s.slice(0, cut > n * 0.6 ? cut : n) + "\n…";
}

/** Annual-report forms the app can read, newest-first preference is by date, not by form. */
export const ANNUAL_FORMS = ["10-K", "10-KT", "10-K405", "20-F", "40-F"] as const;
/** For companies without an annual report yet (recent IPOs): the IPO prospectus. */
export const PROSPECTUS_FORMS = ["424B4", "424B1", "S-1", "F-1"] as const;

/** 20-F: Item 4 = the business, Item 3.D = risk factors, Item 5 = management's review (the MD&A). */
export function twentyFSections(text: string): { business: string; risks: string; mdna: string } {
  const heads: { key: string; re: RegExp }[] = [
    { key: "3", re: /\n\s*item\s*3\s*[.:—–-]?\s*key\s+information/gi },
    { key: "3d", re: /\n\s*(?:item\s*3\s*)?\.?\s*d\s*[.:—–-]\s*risk\s+factors/gi },
    { key: "4", re: /\n\s*item\s*4\s*[.:—–-]?\s*information\s+on\s+the\s+company/gi },
    { key: "4a", re: /\n\s*item\s*4a\s*[.:—–-]?\s*unresolved/gi },
    { key: "5", re: /\n\s*item\s*5\s*[.:—–-]?\s*operating\s+and\s+financial\s+review/gi },
    { key: "6", re: /\n\s*item\s*6\s*[.:—–-]?\s*directors/gi },
  ];
  const hits: { key: string; at: number }[] = [];
  for (const h of heads) for (const m of text.matchAll(h.re)) hits.push({ key: h.key, at: m.index ?? 0 });
  hits.sort((a, b) => a.at - b.at);
  const section = (key: string) => {
    let best = "";
    for (const h of hits.filter((x) => x.key === key)) {
      const next = hits.find((x) => x.at > h.at && x.key !== key && !(key === "3d" && x.key === "3"));
      const body = text.slice(h.at, next ? next.at : Math.min(text.length, h.at + 400_000)).trim();
      if (body.length > best.length) best = body;
    }
    return best;
  };
  return { business: section("4"), risks: section("3d"), mdna: section("5") };
}

/**
 * Any filing laid out with plain headings (40-F exhibits, IPO prospectuses, 10-Qs): finds the BUSINESS,
 * RISK FACTORS and MD&A headings on their own line and takes the longest stretch up to the next major heading.
 */
export function headingSections(text: string): { business: string; risks: string; mdna: string } {
  const lead = String.raw`(?:item\s*[0-9]+[a-z]?(?:\.[a-z])?\s*[.:—–-]?\s*|[0-9]+\.\s*)?`;
  const kinds: { key: string; re: RegExp }[] = [
    { key: "business", re: new RegExp(String.raw`\n\s*${lead}(?:our\s+)?(?:business|business\s+overview|description\s+of\s+(?:the\s+)?business|information\s+on\s+the\s+company)\s*\n`, "gi") },
    { key: "risks", re: new RegExp(String.raw`\n\s*${lead}risk\s+factors\s*\n`, "gi") },
    { key: "mdna", re: new RegExp(String.raw`\n\s*${lead}(?:management['’]?s\s+discussion\s+and\s+analysis[^\n]{0,120}|operating\s+and\s+financial\s+review[^\n]{0,60})\n`, "gi") },
    // other major headings that END a section
    { key: "end", re: /\n\s*(?:item\s*[0-9]+[a-z]?\s*[.:—–-]?[^\n]{0,80}|use\s+of\s+proceeds|dividend\s+policy|capitalization|dilution|management|executive\s+compensation|principal\s+(?:stockholders|shareholders)|certain\s+relationships[^\n]{0,60}|description\s+of\s+(?:capital\s+stock|share\s+capital|securities)|underwriting[^\n]{0,30}|legal\s+matters|experts|where\s+you\s+can\s+find[^\n]{0,60}|index\s+to\s+(?:consolidated\s+)?financial\s+statements|quantitative\s+and\s+qualitative[^\n]{0,60}|controls\s+and\s+procedures|properties|legal\s+proceedings|selected\s+(?:consolidated\s+)?financial\s+data|industry\s+overview|market\s+for\s+registrant[^\n]{0,80})\s*\n/gi },
  ];
  const hits: { key: string; at: number }[] = [];
  for (const k of kinds) for (const m of text.matchAll(k.re)) hits.push({ key: k.key, at: m.index ?? 0 });
  hits.sort((a, b) => a.at - b.at);
  const section = (key: string) => {
    let best = "";
    for (const h of hits.filter((x) => x.key === key)) {
      const next = hits.find((x) => x.at > h.at + 5 && x.key !== key);
      const body = text.slice(h.at, next ? next.at : Math.min(text.length, h.at + 300_000)).trim();
      if (body.length > best.length) best = body;
    }
    return best;
  };
  return { business: section("business"), risks: section("risks"), mdna: section("mdna") };
}

/** Sections from any supported form; a section the form-specific reader misses is filled from the headings. */
export function reportSections(text: string, form: string): { business: string; risks: string; mdna: string } {
  const base = /^10-K/.test(form) ? tenKSections(text) : form === "20-F" ? twentyFSections(text) : { business: "", risks: "", mdna: "" };
  const MIN = 1500;
  if (base.business.length >= MIN && base.risks.length >= MIN && base.mdna.length >= MIN) return base;
  const h = headingSections(text);
  return {
    business: base.business.length >= MIN ? base.business : h.business.length > base.business.length ? h.business : base.business,
    risks: base.risks.length >= MIN ? base.risks : h.risks.length > base.risks.length ? h.risks : base.risks,
    mdna: base.mdna.length >= MIN ? base.mdna : h.mdna.length > base.mdna.length ? h.mdna : base.mdna,
  };
}
