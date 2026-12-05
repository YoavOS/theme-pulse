export const categories = [
  { label: "Contract / partnership", color: "#61b8fa", match: /\b(?:material agreements?|definitive agreement|(?:wins?|awarded?|lands?|secures?|signs?|inks?|announces?)\b.{0,70}\b(?:contracts?|partnerships?|collaborations?|supply agreements?)|partnership or collaboration|contract awards?)\b/i },
  { label: "Deal", color: "#b89afa", match: /\b(?:acquires?|to acquire|acquisition|mergers?|takeovers?|buyouts?)\b/i },
  { label: "Clinical / regulatory", color: "#56cdb2", match: /\b(?:fda|drug approval|regulatory approval|clinical trials?|phase (?:[123]|i{1,3})|topline results)\b/i },
  { label: "Guidance", color: "#ebba66", match: /\b(?:guidance|(?:raises?|lowers?|cuts?|withdraws?|updates?)\b.{0,45}\boutlook)\b/i },
  { label: "Financing", color: "#eb9bc4", match: /\b(?:private placement|secondary offering|equity offering|public offering|debt activity|credit facility|stock repurchase|buybacks?)\b/i },
  { label: "Product", color: "#61b8fa", match: /\b(?:launches?|unveils?|introduces?)\b.{0,65}\b(?:products?|platforms?|apps?|services?|chips?|devices?|models?|features?|systems?|software)\b/i },
  { label: "Leadership", color: "#aeb6cb", match: /\b(?:executive leadership|executive officer|(?:ceo|cfo) (?:steps down|resigns|retires)|appoints?\b.{0,45}\b(?:ceo|cfo))\b/i },
] as const;
export const earnings = { label:"Earnings", color:"#ebba66" } as const;

export const speculation = /\b(?:speculat(?:es?|ed|ing|ion|ive)|rumou?rs?|unconfirmed|potential (?:deal|buyout|takeover|acquisition|merger)|(?:buyout|takeover|merger|acquisition) (?:chatter|talk|hopes?|buzz)|(?:explor(?:es?|ing)|considers?|mulls?|weighs?) (?:a |an |its )?(?:potential |possible )?(?:deal|buyout|takeover|acquisition|merger|sale|strategic alternatives))\b/i;
const commentary = /\?|\b(?:stocks to watch|price prediction|top picks|short interest|unusual options activity|transcripts?|prepared remarks|month in review|week in review)\b|\b(?:stocks?|shares?|ticker)\b.{0,28}\b(?:snaps?|tracks?|gains?|surges?|soars?|jumps?|rallies|rallied|slides?|plunges?|falls?|rises?|drops?|climbs?|dips?|sinks?|tumbles?|hits?|extends?|rall(?:y|ies)|mov(?:es?|ing)|trad(?:es?|ing)|on the move)\b/i;
const disclosedDeal = /\b(?:acquires?|to acquire|acquisition of|merger agreement|(?:agrees?|agreed) to (?:buy|sell|merge)|(?:announces?|launches?|completes?|receives?) (?:an? |the )?(?:tender offer|buyout offer|acquisition|merger|takeover)|completes? (?:its |the )?(?:acquisition|merger))\b/i;
const clinicalUpdate = /\b(?:fda|ema|regulator)\b.{0,80}\b(?:approv(?:es?|ed|al)|accept(?:s|ed|ance)|clear(?:s|ed|ance)|reject(?:s|ed|ion)|designat(?:es?|ed|ion)|clinical hold|response letter|authoriz(?:es?|ed|ation))\b|\b(?:approv(?:es?|ed|al)|clear(?:s|ed|ance)|reject(?:s|ed|ion)|designat(?:es?|ed|ion))\b.{0,40}\b(?:fda|ema)\b|\b(?:topline|top.line|interim|clinical|trial|phase (?:[123]|i{1,3}))\b.{0,65}\b(?:results|data|readout|enrol(?:l)?ment|primary endpoint|met its endpoint|complet(?:es?|ed|ion)|initiat(?:es?|ed|ion)|failed)\b|\b(?:initiates?|launches?|starts?|completes?|halts?|pauses?|discontinues?|resumes?|doses? (?:the )?first patient)\b.{0,65}\b(?:trial|phase (?:[123]|i{1,3}))\b/i;
const earningsHeadline = /\b(?:reports?|posts?|beats?|misses?)\b.{0,65}\b(?:earnings|eps|quarterly results)\b/i;

export function newsCatalyst(title: string) {
  if (!title || speculation.test(title) || commentary.test(title)) return null;
  return categories.find(c => c.label === "Deal" ? disclosedDeal.test(title)
    : c.label === "Clinical / regulatory" ? clinicalUpdate.test(title) : c.match.test(title))
    ?? (earningsHeadline.test(title) ? earnings : null);
}

