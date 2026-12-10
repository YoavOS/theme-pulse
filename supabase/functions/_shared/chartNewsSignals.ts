const SUFFIX = /^(?:inc|incorporated|corp|corporation|co|company|ltd|limited|plc|holdings?|group|the|n\.?v|s\.?a|ag|se|class|[a-z])$/i;
export function catalystMentions(subject: { symbol: string; company?: string | null } | undefined) {
  if (!subject) return () => true;
  const words = (subject.company ?? "").replace(/[^\p{L}\p{N}&' -]/gu, " ").split(/\s+/).filter((w) => w && !SUFFIX.test(w));
  const raw = (subject.company ?? "").replace(/[^\p{L}\p{N}&' -]/gu, " ").split(/\s+/).filter(Boolean);
  let name = words[0] && words[0].length >= 4 ? words[0] : words.slice(0, 2).join(" ");
  if (name.length < 3) name = raw.slice(0, 2).join(" "); // "Nu Holdings"
  const ticker = new RegExp(`(?:^|[^A-Za-z0-9])${subject.symbol.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&")}(?![A-Za-z0-9])`);
  const named = name.length >= 3 ? new RegExp(`(?:^|[^\\p{L}\\p{N}])${name.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu") : null;
  return (headline: string) => {
    if (named?.test(headline)) return true;
    const withoutForeignListings = headline.replace(/\b(?:ASX|BME|BSE|CSE|EPA|FRA|HKEX|KRX|LON|LSE|NSE|OMX|OSE|SIX|SGX|SSE|SWX|TASE|TSE|TSX|TSXV|TYO|XETRA)\s*:\s*[A-Z0-9][A-Z0-9.-]*\b/gi,"");
    return ticker.test(withoutForeignListings);
  };
}

export const categories = [
  { label: "Contract / partnership", color: "#61b8fa", match: /\b(?:material agreements?|definitive agreement|(?:wins?|awarded?|lands?|secures?|signs?|inks?|announces?)\b.{0,70}\b(?:contracts?|partnerships?|collaborations?|supply agreements?)|partnership or collaboration|contract awards?)\b/i },
  { label: "Deal", color: "#b89afa", match: /\b(?:acquires?|to acquire|acquisition|mergers?|takeovers?|buyouts?)\b/i },
  { label: "Clinical / regulatory", color: "#56cdb2", match: /\b(?:fda|drug approval|regulatory approval|clinical trials?|phase (?:[123]|i{1,3})|topline results)\b/i },
  { label: "Guidance", color: "#ebba66", match: /\b(?:guidance|(?:raises?|lowers?|cuts?|withdraws?|updates?)\b.{0,45}\boutlook)\b/i },
  { label: "Financing", color: "#eb9bc4", match: /\b(?:private placement|secondary offering|equity offering|public offering|debt activity|credit facility|(?:stock|share) repurchase|repurchase (?:program|authori[sz]ation|plan)|buybacks?|convertible (?:senior )?notes|senior notes|notes offering|notes due \d{4}|(?:prices?|pricing of|proposed|upsized|launches?) .{0,40}offering|resale .{0,60}shares|at-the-market|registered direct)\b/i },
  { label: "Product", color: "#61b8fa", match: /\b(?:launch(?:es|ed)?|unveils?|introduces?|rolls out|announces commercial availability of)\b.{0,100}\b(?:products?|platforms?|apps?|services?|chips?|devices?|models?|features?|systems?|software|integration|(?:continuous )?glucose monitor(?:ing)?|medical devices?)\b/i },
  { label: "Leadership", color: "#aeb6cb", match: /\b(?:executive leadership|executive officer|(?:ceo|cfo) (?:steps down|resigns|retires)|appoints?\b.{0,45}\b(?:ceo|cfo))\b/i },
  { label: "Analyst", color: "#9fb3ff", match: /\b(?:upgrad(?:es?|ed)|downgrad(?:es?|ed))\b/i },
  { label: "Legal", color: "#e88a7a", match: /\b(?:legal proceedings|litigation|lawsuits?|sues|sued|settles?|settlement|class action|investigation|probe|subpoena|indict(?:ed|ment)|antitrust|injunction|verdict)\b/i },
  { label: "Short report", color: "#f87171", match: /\b(?:short[- ]sellers?|short report|short position (?:in|on)|(?:hindenburg|muddy waters|citron|spruce point|grizzly research|kerrisdale|culper|fuzzy panda|wolfpack|iceberg research|morpheus research|bleecker street|blue orca|j capital|scorpion capital|viceroy research|gotham city research)\b.{0,60}\b(?:report|short|bet|alleg\w*|accus\w*|target\w*)|(?:report|short|bet|alleg\w*|accus\w*|target\w*)\b.{0,40}\b(?:hindenburg|muddy waters|citron|spruce point|grizzly research|kerrisdale|culper|fuzzy panda|wolfpack|iceberg research|morpheus research|bleecker street|blue orca|j capital|scorpion capital|viceroy research|gotham city research))\b/i },
  { label: "Index", color: "#7fd1c7", match: /\b(?:(?:to join|added to|joins?|joining|will replace|to replace|removed from|deleted from)\b.{0,40}\b(?:s&p (?:500|midcap 400|smallcap 600)|nasdaq-100|nasdaq 100|russell (?:1000|2000|3000)|dow jones industrial))\b/i },
] as const;
export const earnings = { label:"Earnings", color:"#ebba66" } as const;

export const speculation = /\b(?:market chatter|in (?:advanced |early |exclusive )?talks|reportedly|people familiar|according to (?:people|sources)|speculat(?:es?|ed|ing|ion|ive)|rumou?rs?|unconfirmed|potential (?:deal|buyout|takeover|acquisition|merger)|(?:buyout|takeover|merger|acquisition) (?:chatter|talk|hopes?|buzz)|(?:explor(?:es?|ing)|considers?|mulls?|weighs?) (?:a |an |its )?(?:potential |possible )?(?:deal|buyout|takeover|acquisition|merger|sale|strategic alternatives))\b/i;
const commentary = /\?|\((?:rating )?(?:up|down)grade\)|reasons? to (?:up|down)grade|\b(?:simply wall st|narrative|valuation|undervalued|overvalued|fair value|trading at a discount|is (?:up|down) \d|explains? why|why (?:the )?(?:stock|shares)|reacting to|in focus|should you|what (?:does it|it) means?|here'?s (?:why|what)|key metrics|is it time to|buy or sell|still a buy|worth buying|stocks to watch|price prediction|top picks|short interest|unusual options activity|transcripts?|prepared remarks|month in review|week in review)\b|\b(?:stocks?|shares?|ticker)\b.{0,28}\b(?:snaps?|tracks?|gains?|surges?|soars?|jumps?|rallies|rallied|slides?|plunges?|falls?|rises?|drops?|climbs?|dips?|sinks?|tumbles?|hits?|extends?|rall(?:y|ies)|mov(?:es?|ing)|trad(?:es?|ing)|on the move)\b/i;
const disclosedDeal = /\b(?:acquires?|to acquire|acquisition of|merger agreement|(?:agrees?|agreed) to (?:buy|sell|merge)|(?:announces?|launches?|completes?|receives?) (?:an? |the )?(?:tender offer|buyout offer|acquisition|merger|takeover)|completes? (?:its |the )?(?:acquisition|merger))\b/i;
const clinicalUpdate = /\b(?:fda|ema|regulator)\b.{0,80}\b(?:approv(?:es?|ed|al)|accept(?:s|ed|ance)|clear(?:s|ed|ance)|reject(?:s|ed|ion)|designat(?:es?|ed|ion)|clinical hold|response letter|authoriz(?:es?|ed|ation))\b|\b(?:approv(?:es?|ed|al)|clear(?:s|ed|ance)|reject(?:s|ed|ion)|designat(?:es?|ed|ion))\b.{0,40}\b(?:fda|ema)\b|\b(?:topline|top.line|interim|clinical|trial|phase (?:[123]|i{1,3}))\b.{0,65}\b(?:results|data|readout|enrol(?:l)?ment|primary endpoint|met its endpoint|complet(?:es?|ed|ion)|initiat(?:es?|ed|ion)|failed)\b|\b(?:initiates?|launches?|starts?|completes?|halts?|pauses?|discontinues?|resumes?|doses? (?:the )?first patient)\b.{0,65}\b(?:trial|phase (?:[123]|i{1,3}))\b|\b(?:begins?|initiates?|starts?|launches?|completes?)\b.{0,45}\b(?:first[- ]in[- ]human|first human|pivotal|feasibility)\b.{0,25}\b(?:stud(?:y|ies)|trials?)\b/i;
const reporting = /\b(?:reports?|reported|announces?|announced|posts?|posted|releases?|released|publishes?|published|delivers?|delivered)\s+(?:(?:its|unaudited|preliminary|consolidated|strong|record)\s+)*(?:(?:(?:first|second|third|fourth) quarter|q[1-4]|full[- ]year|fiscal(?: year)?|annual|half[- ]year|(?:first|second) half|interim|quarterly|fy\d{2,4}|\d{4})\b[\s,–-]+)*(?:(?:financial|operating|operational|unaudited|preliminary|and)\s+)*(?:results|earnings|(?:adjusted |diluted )?eps)\b/i;
const conferenceData = /\b(?:(?:present(?:s|ed)|report(?:s|ed)|share(?:s|d)|unveil(?:s|ed)|publish(?:es|ed)|disclos(?:es|ed))\b.{0,75}\b(?:clinical|efficacy|safety|trial|late[- ]breaking)\s+(?:data|results)|(?:clinical|efficacy|safety|trial|late[- ]breaking)\s+(?:data|results)\b.{0,45}\b(?:presented|reported|unveiled|published))\b/i;
const conferencePreview = /\b(?:to|will|plans? to|scheduled to|expects? to)\s+(?:be\s+)?(?:present(?:ed)?|report(?:ed)?|share(?:d)?|unveil(?:ed)?|publish(?:ed)?|disclos(?:e|ed))\b/i;
const earningsOutturn = /\b(?:beats?|beat|misses?|missed|tops?|topped|exceeds?|exceeded)\s+(?:(?:q[1-4]|adjusted|diluted|quarterly|analysts'|consensus)\s+)*(?:eps|earnings)\s+(?:estimates?|expectations?|consensus)\b/i;
/** Scheduling notices and previews: not the event itself (the dates feed the chart's upcoming events instead). */
const preview = /\b(?:to (?:report|announce|release|host|hold|present|discuss)|will (?:report|announce|release|host)|date for the release|(?:conference|earnings) call|webcast|ahead of|wall street expects|expected to report|preview|what to (?:expect|watch)|gears? up|set to (?:report|announce|release)|reports? (?:next week|tomorrow|this week)|call presentation|call transcript|call highlights)\b/i;
const resultsPreview = /\b(?:to|will|may|could|expected to|set to)\s+(?:report|announce|release|publish|post|beat|miss)\b|\b(?:release date for|date for the release|ahead of|earnings (?:gamble|preview)|what to (?:expect|watch)|set(?:s)? (?:a |the )?(?:high )?bar for|reports? (?:earnings |results )?(?:soon|next week|tomorrow|this week))\b/i;
const earningsCommentary = /\b(?:post[- ]earnings|after earnings|just reported|history says|options trade|annual general meeting|shareholder meeting|voting results)\b/i;
export const isResultsPreview = (title: string) => resultsPreview.test(title);
const unactioned = /\b(?:no plans to|could raise|may raise|might raise|could lower|may lower|might lower|could cut|may cut|might cut|denies?|denied|ruling out|ruled out)\b/i;
const rating = "(?:strong buy|strong sell|market perform|sector perform|equal[- ]weight|overweight|underweight|outperform|underperform|neutral|buy|hold|sell)";
export const analystCoverage = new RegExp(
  "\\b(?:initiat(?:es?|ed)|start(?:s|ed)?|resum(?:es?|ed)|reinstat(?:es?|ed)) (?:coverage\\b|[^;.!?]{2,85}?\\s+(?:at|with)\\s+(?:an?\\s+)?" + rating + "\\b)",
  "i",
);
const targetVerb = "(?:rais(?:es?|ed)|hik(?:es?|ed)|boost(?:s|ed)?|lift(?:s|ed)?|lowers?|lowered|cuts?|slash(?:es|ed)?)";
export const analystPriceTarget = new RegExp(
  "\\b(?:" + targetVerb + "\\b[^;.!?]{0,85}?\\bprice target|price target\\b[^;.!?]{0,65}?\\b" + targetVerb + ")\\s+(?:for\\s+[^;.!?]{2,75}?\\s+)?(?:to|from)\\s+\\$?\\d", "i",
);
const analystContext = /\b(?:coverage|price target|rating|overweight|underweight|outperform|underperform|market perform|sector perform|equal[- ]weight|neutral|buy|sell|hold)\b/i;
/** Law-firm advertising ("investor alert", "deadline", "investigation on behalf of shareholders"). */
const lawFirmAd = /\b(?:law firm|investor alert|shareholder alert|investors? (?:who|with) (?:lost|losses)|deadline|reminds? (?:investors|shareholders)|encourages? (?:investors|shareholders)|on behalf of (?:investors|shareholders)|investigation (?:of|into) (?:possible|potential)|pomerantz|rosen law|levi & korsinsky|bragar|faruqi|gross law|kessler topaz|bernstein liebhard|glancy|schall law|rigrodsky|holzer|kirby mcinerney|bronstein|portnoy|johnson fistel|robbins llp|hagens berman|bleichmar|block & leviton|halper sadeh|ademi|monteverde|wohl & fruchter)\b/i;
const byLabel = (label: string) => categories.find(c => c.label === label)!;
/** News order: what the event is, most specific first. */
const NEWS_ORDER = ["Short report", "Deal", "Clinical / regulatory", "Index", "Analyst", "Legal", "Earnings", "Guidance", "Financing", "Product", "Contract / partnership", "Leadership"] as const;

const moveRecap = /\b(?:stocks?|shares?|ticker)\b.{0,28}\b(?:snaps?|tracks?|gains?|surges?|soars?|jumps?|rallies|rallied|slides?|plunges?|falls?|rises?|drops?|climbs?|dips?|sinks?|tumbles?|hits?|extends?|rall(?:y|ies)|mov(?:es?|ing)|trad(?:es?|ing)|on the move)\b/i;
export function newsCatalyst(title: string): (typeof categories)[number] | typeof earnings | null {
  if (!title || speculation.test(title) || unactioned.test(title)) return null;
  // "X shares jump after FDA approval": the event is what comes after "after"
  if (moveRecap.test(title) && !/\?/.test(title)) {
    const m = /\b(?:after|following|on|as)\b\s+(.{12,})$/i.exec(title);
    if (m && !moveRecap.test(m[1])) {
      if (/\b(?:anticipation|ahead of|awaits?|pending|hopes?)\b/i.test(m[1])) return null;
      const event = classify(m[1]);
      return event === earnings ? null : event;
    }
    return null;
  }
  if (commentary.test(title)) return null;
  return classify(title);
}
function classify(title: string): (typeof categories)[number] | typeof earnings | null {
  if (speculation.test(title) || commentary.test(title)) return null;
  if (!isResultsPreview(title) && !earningsCommentary.test(title) && (reporting.test(title) || earningsOutturn.test(title))
    && !/\b(?:trial|study|meeting|voting) results\b/i.test(title)) return earnings;
  for (const label of NEWS_ORDER) {
    if (label === "Earnings") continue;
    const c = byLabel(label);
    if (label === "Analyst" && (analystCoverage.test(title) || analystPriceTarget.test(title) || (c.match.test(title) && analystContext.test(title)))) return c;
    if (label === "Analyst") continue;
    const hit = label === "Deal" ? disclosedDeal.test(title) : label === "Clinical / regulatory" ? !conferencePreview.test(title) && (clinicalUpdate.test(title) || conferenceData.test(title)) : c.match.test(title);
    if (!hit) continue;

    if (label === "Legal" && lawFirmAd.test(title)) return null;
    if ((label === "Guidance" || label === "Leadership" || label === "Financing") && preview.test(title)) continue;
    return c;
  }
  return null;
}
