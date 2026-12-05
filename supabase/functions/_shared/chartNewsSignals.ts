export const categories = [
  { label: "Contract / partnership", color: "#61b8fa", match: /\b(?:material agreements?|definitive agreement|(?:wins?|awarded?|lands?|secures?|signs?|inks?|announces?)\b.{0,70}\b(?:contracts?|partnerships?|collaborations?|supply agreements?)|partnership or collaboration|contract awards?)\b/i },
  { label: "Deal", color: "#b89afa", match: /\b(?:acquires?|to acquire|acquisition|mergers?|takeovers?|buyouts?)\b/i },
  { label: "Clinical / regulatory", color: "#56cdb2", match: /\b(?:fda|drug approval|regulatory approval|clinical trials?|phase (?:[123]|i{1,3})|topline results)\b/i },
  { label: "Guidance", color: "#ebba66", match: /\b(?:guidance|(?:raises?|lowers?|cuts?|withdraws?|updates?)\b.{0,45}\boutlook)\b/i },
  { label: "Financing", color: "#eb9bc4", match: /\b(?:private placement|secondary offering|equity offering|public offering|debt activity|credit facility|(?:stock|share) repurchase|repurchase (?:program|authori[sz]ation|plan)|buybacks?|convertible (?:senior )?notes|senior notes|notes offering|notes due \d{4}|(?:prices?|pricing of|proposed|upsized|launches?) .{0,40}offering|resale .{0,60}shares|at-the-market|registered direct)\b/i },
  { label: "Product", color: "#61b8fa", match: /\b(?:launches?|unveils?|introduces?)\b.{0,65}\b(?:products?|platforms?|apps?|services?|chips?|devices?|models?|features?|systems?|software)\b/i },
  { label: "Leadership", color: "#aeb6cb", match: /\b(?:executive leadership|executive officer|(?:ceo|cfo) (?:steps down|resigns|retires)|appoints?\b.{0,45}\b(?:ceo|cfo))\b/i },
  { label: "Analyst", color: "#9fb3ff", match: /\b(?:upgrades?|downgrades?|upgraded|downgraded|initiates? coverage|initiated (?:at|with)|(?:resumes?|reinstates?) coverage)\b/i },
  { label: "Legal", color: "#e88a7a", match: /\b(?:legal proceedings|litigation|lawsuits?|sues|sued|settles?|settlement|class action|investigation|probe|subpoena|indict(?:ed|ment)|antitrust|injunction|verdict)\b/i },
  { label: "Short report", color: "#f87171", match: /\b(?:short[- ]sellers?|short report|short position (?:in|on)|(?:hindenburg|muddy waters|citron|spruce point|grizzly research|kerrisdale|culper|fuzzy panda|wolfpack|iceberg research|morpheus research|bleecker street|blue orca|j capital|scorpion capital|viceroy research|gotham city research)\b.{0,60}\b(?:report|short|bet|alleg\w*|accus\w*|target\w*)|(?:report|short|bet|alleg\w*|accus\w*|target\w*)\b.{0,40}\b(?:hindenburg|muddy waters|citron|spruce point|grizzly research|kerrisdale|culper|fuzzy panda|wolfpack|iceberg research|morpheus research|bleecker street|blue orca|j capital|scorpion capital|viceroy research|gotham city research))\b/i },
  { label: "Index", color: "#7fd1c7", match: /\b(?:(?:to join|added to|joins?|joining|will replace|to replace|removed from|deleted from)\b.{0,40}\b(?:s&p (?:500|midcap 400|smallcap 600)|nasdaq-100|nasdaq 100|russell (?:1000|2000|3000)|dow jones industrial))\b/i },
] as const;
export const earnings = { label:"Earnings", color:"#ebba66" } as const;

export const speculation = /\b(?:market chatter|in (?:advanced |early |exclusive )?talks|reportedly|people familiar|according to (?:people|sources)|speculat(?:es?|ed|ing|ion|ive)|rumou?rs?|unconfirmed|potential (?:deal|buyout|takeover|acquisition|merger)|(?:buyout|takeover|merger|acquisition) (?:chatter|talk|hopes?|buzz)|(?:explor(?:es?|ing)|considers?|mulls?|weighs?) (?:a |an |its )?(?:potential |possible )?(?:deal|buyout|takeover|acquisition|merger|sale|strategic alternatives))\b/i;
const commentary = /\?|\((?:rating )?(?:up|down)grade\)|reasons? to (?:up|down)grade|\b(?:simply wall st|narrative|valuation|undervalued|overvalued|fair value|trading at a discount|is (?:up|down) \d|explains? why|why (?:the )?(?:stock|shares)|reacting to|in focus|should you|what (?:does it|it) means?|here'?s (?:why|what)|key metrics|is it time to|buy or sell|still a buy|worth buying|stocks to watch|price prediction|top picks|short interest|unusual options activity|transcripts?|prepared remarks|month in review|week in review)\b|\b(?:stocks?|shares?|ticker)\b.{0,28}\b(?:snaps?|tracks?|gains?|surges?|soars?|jumps?|rallies|rallied|slides?|plunges?|falls?|rises?|drops?|climbs?|dips?|sinks?|tumbles?|hits?|extends?|rall(?:y|ies)|mov(?:es?|ing)|trad(?:es?|ing)|on the move)\b/i;
const disclosedDeal = /\b(?:acquires?|to acquire|acquisition of|merger agreement|(?:agrees?|agreed) to (?:buy|sell|merge)|(?:announces?|launches?|completes?|receives?) (?:an? |the )?(?:tender offer|buyout offer|acquisition|merger|takeover)|completes? (?:its |the )?(?:acquisition|merger))\b/i;
const clinicalUpdate = /\b(?:fda|ema|regulator)\b.{0,80}\b(?:approv(?:es?|ed|al)|accept(?:s|ed|ance)|clear(?:s|ed|ance)|reject(?:s|ed|ion)|designat(?:es?|ed|ion)|clinical hold|response letter|authoriz(?:es?|ed|ation))\b|\b(?:approv(?:es?|ed|al)|clear(?:s|ed|ance)|reject(?:s|ed|ion)|designat(?:es?|ed|ion))\b.{0,40}\b(?:fda|ema)\b|\b(?:topline|top.line|interim|clinical|trial|phase (?:[123]|i{1,3}))\b.{0,65}\b(?:results|data|readout|enrol(?:l)?ment|primary endpoint|met its endpoint|complet(?:es?|ed|ion)|initiat(?:es?|ed|ion)|failed)\b|\b(?:initiates?|launches?|starts?|completes?|halts?|pauses?|discontinues?|resumes?|doses? (?:the )?first patient)\b.{0,65}\b(?:trial|phase (?:[123]|i{1,3}))\b/i;
const earningsHeadline = /\b(?:reports?|reported|announces?|posts?|releases?|delivers?|beats?|misses?|tops?)\b.{0,70}\b(?:(?:first|second|third|fourth|q[1-4]|full[- ]year|fiscal(?: year)?|annual|half[- ]year|interim|preliminary|quarter(?:ly)?)\b.{0,45}\b(?:results|earnings)|earnings|eps)\b/i;
/** Scheduling notices and previews: not the event itself (the dates feed the chart's upcoming events instead). */
const preview = /\b(?:to (?:report|announce|release|host|hold|present|discuss)|will (?:report|announce|release|host)|date for the release|(?:conference|earnings) call|webcast|ahead of|wall street expects|expected to report|preview|what to (?:expect|watch)|gears? up|set to (?:report|announce|release)|reports? (?:next week|tomorrow|this week)|call presentation|call transcript|call highlights)\b/i;
/** Law-firm advertising ("investor alert", "deadline", "investigation on behalf of shareholders"). */
const lawFirmAd = /\b(?:law firm|investor alert|shareholder alert|investors? (?:who|with) (?:lost|losses)|deadline|reminds? (?:investors|shareholders)|encourages? (?:investors|shareholders)|on behalf of (?:investors|shareholders)|investigation (?:of|into) (?:possible|potential)|pomerantz|rosen law|levi & korsinsky|bragar|faruqi|gross law|kessler topaz|bernstein liebhard|glancy|schall law|rigrodsky|holzer|kirby mcinerney|bronstein|portnoy|johnson fistel|robbins llp|hagens berman|bleichmar|block & leviton|halper sadeh|ademi|monteverde|wohl & fruchter)\b/i;
const byLabel = (label: string) => categories.find(c => c.label === label)!;
/** News order: what the event is, most specific first. */
const NEWS_ORDER = ["Short report", "Deal", "Clinical / regulatory", "Index", "Analyst", "Legal", "Earnings", "Guidance", "Financing", "Product", "Contract / partnership", "Leadership"] as const;

const moveRecap = /\b(?:stocks?|shares?|ticker)\b.{0,28}\b(?:snaps?|tracks?|gains?|surges?|soars?|jumps?|rallies|rallied|slides?|plunges?|falls?|rises?|drops?|climbs?|dips?|sinks?|tumbles?|hits?|extends?|rall(?:y|ies)|mov(?:es?|ing)|trad(?:es?|ing)|on the move)\b/i;
export function newsCatalyst(title: string): (typeof categories)[number] | typeof earnings | null {
  if (!title || speculation.test(title)) return null;
  // "X shares jump after FDA approval": the event is what comes after "after"
  if (moveRecap.test(title) && !/\?/.test(title)) {
    const m = /\b(?:after|following|on|as)\b\s+(.{12,})$/i.exec(title);
    if (m && !moveRecap.test(m[1])) return classify(m[1]);
    return null;
  }
  if (commentary.test(title)) return null;
  return classify(title);
}
function classify(title: string): (typeof categories)[number] | typeof earnings | null {
  if (speculation.test(title) || commentary.test(title)) return null;
  for (const label of NEWS_ORDER) {
    if (label === "Earnings") { if (earningsHeadline.test(title) && !preview.test(title)) return earnings; continue; }
    const c = byLabel(label);
    const hit = label === "Deal" ? disclosedDeal.test(title) : label === "Clinical / regulatory" ? clinicalUpdate.test(title) : c.match.test(title);
    if (!hit) continue;
    if (label === "Legal" && lawFirmAd.test(title)) return null;
    if ((label === "Guidance" || label === "Leadership" || label === "Financing") && preview.test(title)) continue;
    return c;
  }
  return null;
}
