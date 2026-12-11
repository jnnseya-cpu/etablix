/**
 * The parts with no database behind them: triggers, sources, parsing.
 *
 * WHY THESE ARE SEPARATE. signals-check.mjs is a diagnostic — it reads a URL
 * and says whether it answers. It needs none of the storage, yet it imported
 * the queue, which imports the store, which imports node:sqlite. On a host
 * running Node 20 that is not a built-in module, so the tool for diagnosing a
 * problem could not start, with an error about SQLite that had nothing to do
 * with anything it does.
 *
 * A diagnostic that cannot run on the machine you are diagnosing is not a
 * diagnostic. So the pure half lives here and depends on nothing but Node:
 * the check tool runs anywhere fetch exists, inside the container or on the
 * host, whatever version it happens to be.
 */
import crypto from "node:crypto";
// contact.js depends on nothing but itself, so parse.js stays pure and the
// diagnostic tools still run on a host with no SQLite.
import { isRoleAddress } from "./contact.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * WHERE THE SOURCE LIST LIVES, AND A CLAIM THAT WAS WRONG.
 *
 * The file this shipped with said "sources are data, not code — edit the file
 * and the next sweep picks it up; no deploy". That is true of a checkout and
 * false of this deployment. content/ is copied into the Docker image at build
 * time, so editing /opt/etablix/content on the host changes a file the running
 * container never reads, and the next deploy overwrites it anyway. Following
 * that instruction would have looked exactly like the watcher ignoring the
 * list.
 *
 * So the live list belongs on the data volume, which is mounted, persists
 * across deploys and is the only writable thing in there. The copy in the
 * repository becomes a seed: it is written to the volume once, if nothing is
 * there yet, and is never read again. After that the file on the volume is
 * the truth and editing it needs no deploy — which is what was promised.
 */
const REPO_SOURCES = path.join(root, "content", "signals", "sources.json");

/**
 * AND THE PROMISE WAS STILL NOT KEPT, WHICH THE FIRST LIVE RUN PROVED.
 *
 * This resolved the volume only when ETABLIX_DATA_DIR was set. Nothing sets it
 * in production: deploy.sh mounts the named volume at /app/backend/data and
 * store.js finds it by falling back to that path, not by reading an
 * environment variable. So on the server DATA_DIR was null, the live list was
 * never used, and the check tool printed "reading: /app/content/signals/
 * sources.json" — the copy baked into the image, which a deploy overwrites.
 *
 * Editing the list without a deploy would have silently done nothing for the
 * second time. The fix is to default to the same path store.js defaults to,
 * computed here rather than imported, because parse.js must not reach the
 * store. A test asserts the two agree, so the next person to move it moves
 * both.
 */
const DATA_DIR = process.env.ETABLIX_DATA_DIR
  ? path.resolve(process.env.ETABLIX_DATA_DIR)
  : path.join(root, "backend", "data");
const LIVE_SOURCES = path.join(DATA_DIR, "signals-sources.json");

export function sourcesFile() {
  if (process.env.ETABLIX_SIGNALS_SOURCES) return path.resolve(process.env.ETABLIX_SIGNALS_SOURCES);
  if (!fs.existsSync(path.dirname(LIVE_SOURCES))) return REPO_SOURCES;
  if (!fs.existsSync(LIVE_SOURCES)) {
    // Seeded once, and only if the volume has nothing. A deploy must never
    // overwrite a list somebody has edited.
    try { fs.copyFileSync(REPO_SOURCES, LIVE_SOURCES); } catch { return REPO_SOURCES; }
  }
  return LIVE_SOURCES;
}

/**
 * AND THE OTHER HALF OF "SEEDED ONCE", WHICH IS A TRAP I WALKED INTO MYSELF.
 *
 * The live copy is never overwritten, so that somebody's hand edit survives a
 * deploy. The unavoidable consequence is that a change to the repository copy
 * does NOT reach the server either — and the first time that mattered, a whole
 * commit's worth of new source settings sat in the image doing nothing while
 * the server went on reading the older list. Nothing was broken, nothing was
 * logged, and the only symptom was a sweep behaving like the version before.
 *
 * Refusing to overwrite is still right. Being silent about it is not. So the
 * repo copy carries a version, and anything that reads the list can say when
 * the two have diverged. It reports; it never decides.
 */
export function seedStatus() {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
  const version = (list) => (Array.isArray(list) && list[0] && Number(list[0]._version)) || 0;
  const live = sourcesFile();
  if (path.resolve(live) === path.resolve(REPO_SOURCES)) return { seeded: false, live, repo: REPO_SOURCES };
  const liveVersion = version(read(live));
  const repoVersion = version(read(REPO_SOURCES));
  return {
    seeded: true, live, repo: REPO_SOURCES, liveVersion, repoVersion,
    stale: repoVersion > liveVersion,
  };
}

export const TRIGGERS = [
  // HOW THE TRADE PRESS ACTUALLY WRITES. The first version of this matched
  // "has been awarded a contract" and scored ten items from a live UK
  // construction awards feed at zero. Nobody writes that. They write wins,
  // lands, secures, nets, bags, named on, picked for, gets the nod. Ten
  // items and no hits was not a quiet market, it was a wrong list, and it
  // would have been read as the former for weeks.
  { id: "award", label: "Contract awarded or contractor appointed", weight: 3,
    patterns: [
      /\b(wins?|won|lands?|secures?|nets?|bags?|clinches?|scoops?)\b[^.]{0,70}\b(contracts?|deals?|jobs?|schemes?|works|packages?|frameworks?|projects?)\b/i,
      /\b(contracts?|deals?|jobs?|schemes?|works|packages?|frameworks?)\b[^.]{0,50}\b(win|won|awarded|handed|landed)\b/i,
      /\b(awarded|appointed|selected|chosen|named|picked|confirmed)\b[^.]{0,70}\b(contracts?|contractors?|suppliers?|partners?|frameworks?|to (build|deliver|design))\b/i,
      // "OCU Utility Services awarded Walpole SGT4 substation WORKS". The
      // pattern above wanted a contract noun and "works", "package" and
      // "scheme" are not in it, so the plainest phrasing in a real award
      // notice — the one the procurement portals themselves use — missed.
      /\b(awarded|appointed|selected|chosen|named|picked)\b[^.]{0,70}\b(works|packages?|schemes?|projects?|jobs?|lots?)\b/i,
      // The ACTIVE voice, where the client is the subject: "SSEN awards the
      // works", "Network Rail issues the framework". Every pattern above is
      // passive or contractor-led, so the client-led half of the trade press
      // was invisible. A contract noun is still required, so an industry
      // awards ceremony does not qualify.
      /\b(awards?|issues?|lets?)\b[^.]{0,70}\b(contracts?|deals?|works|packages?|frameworks?|projects?|jobs?)\b/i,
      /\b(main|principal|managing|tier[- ]?1|lead)?\s*contractor\b[^.]{0,50}\b(appointed|selected|named|confirmed|revealed|chosen|lined up)\b/i,
      // "Contractor appointed for the campus" — the noun leads and no contract
      // word follows, which the patterns above all required.
      /\b(contractor|builder|supplier|partner)\s+(appointed|selected|named|chosen|confirmed)\b/i,
      /\b(preferred bidder|contractor revealed|winner revealed|gets the nod|green ?lit)\b/i,
      // "Kier ON BOARD FOR Manchester tram stop upgrade" — a real Construction
      // Enquirer headline that scored nothing. This is how that paper says
      // appointed, and it says it constantly.
      /\b(on board|lined up|in the frame|in line|tapped)\s+(for|to)\b/i,
      /\bsigns?\b[^.]{0,40}\b(contracts?|deals?|agreements?)\b/i,
    ] },

  // A price tag in a headline is the single most reliable sign that a real
  // scheme has just become real. It is also how this press writes.
  { id: "value", label: "A scheme with a price on it", weight: 2,
    patterns: [
      /[£€$]\s?\d+(\.\d+)?\s?(m\b|bn\b|billion|million)/i,
      // "600 million euro", "€600 million", "EUR 4.17m" — the European
      // portals write it every one of these ways and sterling-only missed
      // all of them.
      /\b\d+(\.\d+)?\s?(m|bn|billion|million)\s+(euro|euros|pounds|dollars)\b/i,
      /\b(EUR|GBP|USD)\s?\d+(\.\d+)?\s?(m|bn|billion|million)?\b/,
    ] },

  { id: "consent", label: "Consent or permission granted", weight: 3,
    patterns: [
      /\b(planning (permission|consent|approval)|consent)\b[^.]{0,50}\b(granted|approved|secured|won|given|obtained)\b/i,
      /\b(approves?|approved|grants?|granted|backs?|backed|green ?light)\b[^.]{0,60}\b(scheme|plans?|project|development|application|proposals?)\b/i,
      /\bsection 36\b[^.]{0,50}\b(approv|grant|consent)/i,
      /\bdevelopment consent order\b[^.]{0,40}\b(granted|approved|made)\b/i,
      /\b(plans?|proposals?|application|scheme|project|development)\b[^.]{0,40}\b(approved|cleared)\b/i,
      // "Given the go-ahead" needs no noun in front of it: the phrase only
      // ever means one thing, and it is how half the trade press says it.
      /\bgiven the go[- ]?ahead\b/i,
      /\bgets? the go[- ]?ahead\b/i,
      // "Data centre approved", "Solar farm consented", "Substation cleared".
      // The thing approved is named and no planning noun follows it, which
      // every pattern above required.
      /\b(cent(re|er)|campus|farm|plant|station|facility|site|works|terminal|depot|village|park|hub)\b[^.]{0,30}\b(approved|consented|cleared|granted)\b/i,
    ] },

  { id: "transfer", label: "Project sold or transferred to an owner", weight: 3,
    patterns: [
      /\b(acquires?|acquired|acquisition|buys?|bought|purchases?)\b[^.]{0,70}\b(project|scheme|portfolio|site|stake|business)\b/i,
      /\b(sold|sells?|divests?|divested|divestment|disposal)\b[^.]{0,70}\b(project|scheme|portfolio|site|stake)\b/i,
      /\bcompletes? the (sale|acquisition|purchase)\b/i,
      /\b(takes? over|change of ownership|new owner)\b/i,
    ] },

  { id: "close", label: "Financial close or investment decision", weight: 3,
    patterns: [/\bfinancial close\b/i, /\bfinal investment decision\b/i, /\bFID\b/,
               /\breaches? (financial )?close\b/i, /\b(funding|investment) (secured|agreed|signed)\b/i] },

  // WEIGHT 3, NOT 2, AND THE REASON IS COMMERCIAL RATHER THAN TECHNICAL.
  // A construction start is late for the best version of this work — by then
  // the contractor is appointed and the site establishment is largely
  // decided. But an active site with a compound still buys services, and at
  // weight 2 a bare "construction begins" scored below the threshold and was
  // never seen at all. Better to read it ranked low than not to read it.
  { id: "mobilise", label: "Construction starting", weight: 3,
    patterns: [
      /\b(construction|works|enabling works|building|groundworks?)\b[^.]{0,40}\b(begin|begins|start|starts|started|commence|commences|under ?way|get(s)? going)\b/i,
      /\b(ground|spade)[- ]?break/i, /\bsite establishment\b/i, /\bmobilis(ation|ing|e)\b/i,
      /\b(on site|start on site|work starts)\b/i,
      /\bfirst (concrete|steel|sod|turf)\b/i,
    ] },

  /**
   * A LIVE OPPORTUNITY, WITH A DATE ON IT.
   *
   * WHY THIS WAS MISSING, AND IT IS THE BIGGEST HOLE OF THE LOT. Every source
   * in the list was trade press — somebody writing about a decision after it
   * was taken. The decisions themselves are published, in full, with the
   * winner named, the value stated and the dates given, on the procurement
   * portals: Find a Tender, Contracts Finder, Sell2Wales, Public Contracts
   * Scotland, TED, TenderNed. A watcher that reads only the commentary will
   * always be a week behind the record, and will never see the notices the
   * press does not bother to cover — which is most of them.
   */
  { id: "tender", label: "An open opportunity we could bid", weight: 3,
    patterns: [
      /\b(contract|tender|procurement|concession)\s+notice\b/i,
      /\b(invitation to tender|\bITT\b|invitation to negotiate|request for (quotation|proposal)|\bRFQ\b|\bRFP\b)\b/i,
      /\b(expressions? of interest|\bEOI\b|pre[- ]?qualification|\bPQQ\b|selection questionnaire|\bSQ\b)\b/i,
      /\b(closing date|deadline for (receipt|submission|tenders|participation|requests)|tenders? (are )?invited|bids? (are )?invited|seeking (a )?(contractor|supplier|provider))\b/i,
      // "Framework FOR highways services" is how a council titles one, and
      // only "framework agreement" and "framework opportunity" matched.
      /\b(dynamic purchasing( system)?|\bDPS\b|framework (agreement|opportunity|for)|call[- ]off)\b/i,
      /**
       * THE SINGLE MOST VALUABLE THING ON A PORTAL, AND IT SCORED ZERO.
       *
       * The Procurement Act 2023 renamed the dynamic purchasing system a
       * DYNAMIC MARKET, and I matched only the old name. National Grid's
       * substation construction market — open-ended, every English region and
       * Wales, site welfare facilities and security named in its own scope —
       * fired no trigger at all. Right sector, work plainly in it, and nothing
       * said an opportunity existed, so it never reached the queue.
       *
       * These are the best entries a portal has: open-ended, no deadline to
       * miss, admission at any time and no cap on members. QUDM is Find a
       * Tender's own abbreviation for the utilities version and appears in the
       * body text of every one of them.
       */
      /\b(dynamic market|\bQUDM\b|qualification system|market intention notice)\b/i,
      /\b(apply to join|admission to the (market|system)|open to new (suppliers|members|entrants))\b/i,
      /\bopen (to|for) (tender|bid)/i,
      // "RACE STARTS FOR £800m south Wales civils framework" — a framework
      // coming to market, which is the earliest point at which we can bid,
      // and the trade press announces it exactly like this.
      /\b(race|hunt|search|contest|bidding)\b[^.]{0,20}\b(starts?|begins?|is on|under ?way|opens?)\b[^.]{0,60}\b(framework|contracts?|deals?|works|jobs?|packages?)\b/i,
      /\b(framework|contracts?|works|packages?|schemes?)\b[^.]{0,40}\b(to market|out to tender|up for grabs|put out|goes out)\b/i,
    ] },

  /**
   * A PROCUREMENT THAT HAS BEEN ANNOUNCED AND HAS NOT STARTED.
   *
   * THE DEFECT THIS CAME OUT OF. Defence Construction Canada published an
   * Advanced Procurement Notice for a 60MW data centre worth up to CA$1.85bn,
   * with the notice itself "expected to be posted in the winter of 2027". The
   * watcher read "Procurement Notice", fired the tender trigger and ranked it
   * OPEN — act this week — for a competition that does not exist for over a
   * year, above items with a real closing date on them.
   *
   * An advance notice is the opposite of a live one, and it is the single
   * earliest sight of a scheme there is: fourteen months to understand it, to
   * find who will bid it, and in this case to deal with a security clearance
   * that cannot be obtained quickly. So it earns its own trigger and its own
   * place — queued, ranked, and emphatically not urgent.
   */
  { id: "forward", label: "Announced for later — a forward notice", weight: 2,
    patterns: [
      /\b(advance[d]?|forward|early|planned|preliminary)\s+procurement\s+notice\b/i,
      /\bprior information notice\b/i,
      /\bnotice of (intent|future|upcoming)\b/i,
      /\b(procurement|tender|notice|competition)\b[^.]{0,50}\b(expected to be (posted|published|issued)|will be (posted|published|issued)|anticipated|forthcoming|in the pipeline)\b/i,
      /\b(future|upcoming|planned|anticipated)\s+(opportunit|procurement|competition|tender)/i,
      /\bpipeline notice\b/i,
    ] },

  /**
   * A DOOR SOMEBODY HAS DELIBERATELY LEFT OPEN.
   *
   * The highest-value thing on the list and the watcher had no idea it
   * existed. When a client or a principal contractor runs a Meet the Buyer,
   * a supplier day or an early market engagement, they are asking to be
   * approached — the approach needs no excuse, no cold opening and no
   * apology, and the date is published. Nothing else in this file finds a
   * moment where the other side has already said yes to being contacted.
   */
  { id: "supplier-event", label: "They are asking to meet suppliers", weight: 3,
    patterns: [
      /\bmeet[- ]the[- ]buyer\b/i,
      /\b(supplier|supply chain|industry|bidder'?s?|contractor)\s+(day|event|briefing|forum|workshop|webinar|engagement|roadshow)\b/i,
      /\b(early )?market (engagement|consultation|sounding|testing|warming)\b/i,
      /\bsupply chain (opportunit|event|portal|register|briefing)/i,
      /\b(pre[- ]?market|pre[- ]?procurement)\s+engagement\b/i,
      /\bregister (your )?interest\b/i,
    ] },

  /**
   * EARLIER THAN ANY TRIGGER HERE FIRED, WHICH IS WHERE THE WORK IS WON.
   *
   * Consent granted is already late for site-establishment work: by then the
   * developer has a programme and often a contractor. The money moves one
   * step before that — an eligibility submission to Ofgem, a pre-construction
   * funding request, a planning application lodged, a scoping report issued.
   * Those name the scheme, the promoter and roughly when construction starts,
   * eighteen months before anybody is asking for a quote. Low weight on
   * purpose: it queues, it does not shout.
   */
  { id: "prefunding", label: "Funded or submitted, not yet consented", weight: 2,
    patterns: [
      /\b(eligibility|pre[- ]construction|early construction)\s+(submission|funding|request|application)\b/i,
      /\b(submits?|submitted|lodges?|lodged|files?|filed)\b[^.]{0,60}\b(application|submission|proposal|needs case|business case|plans?)\b/i,
      /\b(application|submission)\b[^.]{0,40}\b(submitted|lodged|accepted|validated|registered)\b/i,
      /\b(ASTI|RIIO[- ]?T\d|\bLOTI\b|\bCSNP\b|Great Grid (Upgrade|Partnership))\b/,
      /\b(scoping (report|opinion)|\bEIA\b scoping|environmental impact assessment)\b/i,
      /\b(funding|investment)\b[^.]{0,40}\b(approved|allocated|committed|earmarked)\b/i,
      /\b(preferred (route|site|option)|route (corridor|refinement))\b/i,
    ] },

  /**
   * A PUBLISHED DATE AND A ROOM FULL OF THE PROMOTER'S STAFF.
   *
   * A consultation drop-in is not a sales event, and it is not treated as
   * one. It is a fixed, dated point at which a named scheme's project team
   * is in public and the scheme's scale, programme and compound locations
   * are on the boards. It is also the cheapest possible way to learn whether
   * a scheme has a temporary worker estate at all.
   */
  { id: "consultation", label: "Consultation or public event, with a date", weight: 2,
    patterns: [
      /\b(public|statutory|community|non[- ]statutory)\s+(consultation|exhibition|engagement)\b/i,
      /\b(drop[- ]?in|open day|information (event|session)|public (meeting|event|exhibition))\b/i,
      /\bconsultation\b[^.]{0,40}\b(opens?|launch(es|ed)?|runs?|closes?|begins?)\b/i,
      /\bhave your say\b/i,
    ] },

  /**
   * THE SCHEME MOVED, SO THE NEXT PACKAGE IS BEING PRICED NOW.
   *
   * A tunnel drive finishing, a TBM coming out, first power, energisation,
   * topping out: each one means a contractor who is already on that site is
   * about to need the next thing, and that the site establishment they have
   * is about to be wrong for the next phase. These never read as news about
   * a contract, so nothing here caught them.
   */
  { id: "phase", label: "A phase finished, the next one starts", weight: 2,
    patterns: [
      /\b(tunnel (drive|boring)|\bTBM\b)\b[^.]{0,50}\b(complete|completed|finish(es|ed)?|breakthrough|through|removed?|extract)/i,
      /\b(breakthrough|topping out|topped out|energis(ed|ation)|energiz(ed|ation)|first power|first (export|generation)|commissioning|handover|handed over)\b/i,
      /\b(phase|stage|package)\s+(one|two|three|1|2|3|\w+)\b[^.]{0,40}\b(complete|completed|finished|begins?|starts?)\b/i,
      /\b(completes?|completed)\b[^.]{0,50}\b(works|tunnel|section|span|deck|foundation|platform|drive)\b/i,
      /\b(next|second|final)\s+phase\b/i,
    ] },

  { id: "scale", label: "A workforce large enough to need housing", weight: 2,
    patterns: [
      /\b([2-9]\d{2,}|\d{1,3},\d{3})\s+(workers|operatives|people|staff|jobs|personnel)\b/i,
      /\b(worker|workers|workforce|construction|temporary)[- ]?(accommodation|village|camp|lodge|housing)\b/i,
      /\bpeak workforce\b/i,
      /\b(creat(e|es|ing)|support(s|ing)?)\b[^.]{0,30}\b([2-9]\d{2,}|\d{1,3},\d{3})\s+jobs\b/i,
    ] },
];

/**
 * THE SIX SECTORS ETABLIX SELLS INTO, AND WHY THEY ARE SCORED SEPARATELY.
 *
 * The triggers answer "has something happened". They do not answer "is it
 * ours", and without that a retail park award and a substation award score
 * identically — so a general construction feed buries the one that matters
 * under thirty that do not. The sector carries no veto: a signal with no
 * sector still queues, because a moment in an unnamed sector is still a
 * moment. It carries weight and a label, so the queue can be ranked and
 * filtered by the thing that actually decides relevance.
 *
 * These are the sectors as the business states them publicly, in the same
 * order, so the queue and the sales argument cannot drift apart.
 */
export const SECTORS = [
  { id: "grid", label: "Grid and power",
    patterns: [/\b(substation|switchyard|converter station|transmission|overhead line|OHL|pylon|grid connection|national grid|cable (project|route|works|circuit)|underground cable|subsea cable|HVDC|high[- ]voltage|\b\d{2,3}\s?kV\b|electricity network|interconnector|distribution network operator|DNO|SSEN|SP Energy|Ofgem)\b/i] },

  { id: "renewables", label: "Renewable energy",
    patterns: [/\b(offshore wind|onshore wind|wind farm|windfarm|turbine|solar farm|solar park|photovoltaic|\bPV\b|battery (energy )?storage|\bBESS\b|pumped storage|hydro|green hydrogen|electrolyser|electrolyzer|nuclear|\bSMR\b|small modular reactor)\b/i] },

  { id: "datacentres", label: "Data centres",
    patterns: [/\b(data ?cent(re|er)|hyperscale|colocation|co-location|\bDC\b campus|\d+\s?MW\s+(IT|campus|facility)|server farm|cloud campus)\b/i] },

  { id: "rail", label: "Rail and major civils",
    patterns: [/\b(rail|railway|network rail|HS2|station (upgrade|redevelopment)|tunnelling|tunnel boring|\bTBM\b|viaduct|highways? (england|services|framework|network|maintenance|improvement)|national highways|\bhighway works\b|carriageway|motorway|bypass|bridge replacement|(rail|train|tram|traction|engineering) depot|harbour|\bpiers?\b|quay|jetty|sea ?wall|breakwater|flood defence|coastal defence)\b/i] },

  { id: "industrial", label: "Industrial and mining",
    // "terminal" and "camp" both had to be qualified. A card payment terminal
    // and an airport terminal are not port infrastructure, and a summer camp
    // for young people is not a worker camp — between them they were the route
    // by which a staff travel contract reached the queue.
    patterns: [/\b(mining|quarry|smelter|refinery|petrochemical|process plant|gigafactory|manufacturing (plant|facility)|steelworks|cement works|(port|rail|freight|oil|gas|bulk|container|marine) terminal|port expansion|(worker|workers|workforce|construction|mining) (village|accommodation|camp)|\bmine\b[^.]{0,20}\b(site|shaft|development|expansion|project)\b)/i] },

  { id: "epc", label: "Developers and EPCs",
    // THE NOISIEST SECTOR IN THE FILE, and all of it from three bare words.
    // "developer" is a software developer far more often than a scheme
    // promoter; bare "EPC" is an Energy Performance Certificate; and an
    // "outage" is as likely to be an IT system as a refinery.
    patterns: [/\b(EPC (contractor|contract|works)|(property|energy|renewable|solar|wind|scheme|site|project) developer|independent power producer|\bIPP\b|turnaround|(plant|station|refinery|process|unit) (shutdown|outage)|(shutdown|outage|turnaround) (contractor|works|scope|campaign)|planned (shutdown|outage)|planned maintenance (period|shutdown))\b/i] },
];

/** Which of ours a piece of text belongs to. None is a valid answer. */
export function classify(text) {
  const hit = SECTORS.filter((s) => s.patterns.some((p) => p.test(text))).map((s) => s.id);
  // THE TELECOMS VETO. A fibre optic transmission system matched "grid" on the
  // bare word "transmission". It is dropped only when the grid match rests on
  // an ambiguous word AND nothing unmistakably electrical is present — so
  // "132kV transmission upgrade with fibre pilot wire" keeps its sector and a
  // microwave transmission network does not acquire one.
  if (!hit.includes("grid")) return hit;
  if (!isTelecoms(text)) return hit;
  if (PLAINLY_ELECTRICAL.test(text)) return hit;
  if (!AMBIGUOUS_GRID.test(text)) return hit;
  return hit.filter((id) => id !== "grid");
}

export const SECTOR_LABEL = Object.fromEntries(SECTORS.map((s) => [s.id, s.label]));

/** What a sector match is worth. Enough to separate, never enough to admit. */
export const SECTOR_WEIGHT = 3;

/**
 * Sectors that are plainly not ours, and the one case where saying so matters.
 *
 * At weight 2 a retail park award outscored a data centre appointment, which
 * is the complaint this whole change answers: the triggers knew something had
 * happened and nothing knew whether it was ours. Raising the sector weight
 * separates the two, but a general construction feed is still mostly housing,
 * retail and schools — real awards, real money, no temporary worker estate and
 * no work for us.
 *
 * So an item that matches one of these AND matches none of ours is pushed
 * below the threshold rather than ranked beneath it. The "and" is load
 * bearing: a data centre on a retail park is still a data centre, and a
 * station redevelopment is still rail.
 */
export const OFF_SECTOR = [
  /\b(hous(e|ing)|homes?|residential|apartments?|flats?|build[- ]to[- ]rent|student accommodation|care home|retirement)\b/i,
  /\b(retail|shopping cent(re|er)|supermarket|store|leisure cent(re|er)|hotel|restaurant|stadium)\b/i,
  /\b(school|academy|college|university building|classroom|nursery)\b/i,
  /\b(office (block|fit[- ]?out|refurbishment)|fit[- ]?out|refurbishment of)\b/i,
];
export const OFF_SECTOR_PENALTY = 3;

/**
 * WHAT KIND OF MOMENT IT IS — AND WHY ONE QUEUE WAS NOT ENOUGH.
 *
 * Everything above answers "has something happened". Nothing answered "and
 * what do I do about it today", so a notice closing in eleven days sat in the
 * same undifferentiated list as a consultation about a scheme that breaks
 * ground in 2028. Those need opposite reactions and they were ranked as peers.
 *
 *   open       a live opportunity with a date. Act this week or lose it.
 *   confirmed  it has happened, somebody holds it. Approach the holder.
 *   early      funded, submitted or being consulted on. Build the relationship.
 *
 * This is a classification, not a filter: all three queue. An early signal
 * approached well is worth more than a confirmed one approached late, which is
 * exactly why they must not be read as the same thing.
 */
export const OPEN_TRIGGERS = ["tender", "supplier-event"];
export const CONFIRMED_TRIGGERS = ["award", "close", "transfer", "mobilise"];

export function stage(triggers = []) {
  const t = new Set(triggers);

  /**
   * A FORWARD NOTICE IS NOT AN OPEN ONE, WHATEVER ELSE MATCHED.
   *
   * "Advanced Procurement Notice" contains the words "Procurement Notice", so
   * the tender trigger fires on it and the thing read as open. It is the
   * opposite: a competition announced for later, in the case that found this,
   * fourteen months later. So the forward reading wins over the tender one.
   *
   * A supplier event survives it, because a Meet the Buyer held NOW for a
   * procurement coming later is a real date on a real calendar, and that is
   * exactly the moment this whole queue exists to catch.
   */
  if (t.has("forward") && !t.has("supplier-event")) t.delete("tender");

  if ([...t].some((x) => OPEN_TRIGGERS.includes(x))) return "open";
  if ([...t].some((x) => CONFIRMED_TRIGGERS.includes(x))) return "confirmed";
  return "early";
}

/**
 * THE STAGE A ROW IS IN *TODAY*, WHICH IS NOT THE STAGE IT WAS WRITTEN WITH.
 *
 * stage() reads a notice once, at the moment it is queued, and the answer is
 * stored on the row. Nothing ever looked at it again, so a notice queued while
 * open and closing on the Friday still read "Open to bid" the following week —
 * reported from the live queue on 11 December 2026.
 *
 * The sweep DOES refuse an already-expired notice at line 286, so this was
 * invisible in testing: every row admitted was open when it arrived. The rot
 * only shows up with the passage of time, which no single sweep has.
 *
 * COMPUTED, NEVER WRITTEN BACK. The stored stage is what the notice said when
 * it was read and that record is not edited — the same reason an outbox log is
 * never rewritten to match a corrected position. A reader is shown the derived
 * answer; the row keeps its history.
 */
export function effectiveStage(row, now = Date.now()) {
  const stored = (row && row.stage) || "early";
  if (stored !== "open") return stored;
  const at = row && row.deadlineAt;
  if (!at) return stored;              // no date was parsed; nothing to age it against
  return at < now ? "closed" : "open";
}

/** Did this row's own deadline pass while it sat in the queue? */
export const hasExpired = (row, now = Date.now()) =>
  Boolean(row && row.stage === "open" && row.deadlineAt && row.deadlineAt < now);

export const STAGE_LABEL = {
  open: "Open to bid",
  confirmed: "Awarded or under way",
  early: "Early — before the work is let", closed: "Closed — the date has passed" };

/**
 * THE NAMES IN THE ITEM, AND A WARNING ABOUT WHAT THEY ARE.
 *
 * The thing the queue was missing was not information, it was the ANSWER TO
 * "who do I write to". An award notice says a client let a contract; the
 * person who needs temporary accommodation, welfare and a compound is the
 * contractor who won it. The queue showed the source and the headline and
 * made a reader open every link to find the one name that decides whether
 * the signal is worth an hour.
 *
 * HOW IT DECIDES, AND WHAT IT WILL GET WRONG. A capitalised run qualifies if
 * it either ends in a company-ish word (Ltd, Group, Infrastructure, Civils,
 * UK...) or sits within sixty characters of an appointment word. That catches
 * "OCU Utility Services", "United Infrastructure", "Hochtief UK" and will
 * sometimes catch a place name or a scheme name instead. So it is labelled on
 * screen as names FOUND IN THE ITEM, not as the contractor, and a reader is
 * told to check it. A hint that is honest about being a hint saves the hour;
 * a guess dressed as a fact costs a misdirected approach.
 */
const COMPANY_TAIL = /^(ltd|limited|plc|llp|group|holdings|construction|constructions|constructors|constructor|civils|civil|infrastructure|utilities|utility|contractors|contractor|contracting|engineering|services|service|partnership|consortium|joint venture|\bjv\b|uk|international|energy|power|networks|rail|solutions|industries|works)$/i;

// Words that mean "this is an organisation" wherever they sit in the name.
// Kept deliberately short: every addition is a new way to be confidently wrong.
const COMPANY_INSIDE = /^(construction|infrastructure|utilities|civils|engineering|contractors|contracting|networks|transmission|energy|power|rail|logistics|industries)$/i;

const APPOINTMENT_NEAR = /\b(wins?|won|lands?|secures?|awarded|awards?|appoints?|appointed|named|selected|chosen|preferred bidder|supplier|contractor|principal contractor)\b/i;

// Words that start a sentence or a headline and are capitalised for that
// reason alone. Without this, "The Walpole scheme" becomes an organisation.
const NOT_A_NAME = new Set([
  "the","a","an","and","or","but","for","from","with","after","as","at","by","in","on","of","to","this","that","new","first","two","three","more","up","over","under","into",
  "january","february","march","april","may","june","july","august","september","october","november","december",
  "monday","tuesday","wednesday","thursday","friday","saturday","sunday",
  "contract","contracts","tender","tenders","notice","award","awards","project","scheme","works","framework","construction","phase","stage","package",
]);

/**
 * IS THE CAPITALISATION TELLING US ANYTHING?
 *
 * THE DEFECT THIS ANSWERS, AND IT CAME STRAIGHT OFF THE LIVE RUN. Find a
 * Tender titles are Title Case: "HPB - Provision of Radioactive Waste
 * Management Services", "Pricing Agreement - Cough Assist Therapy Devices".
 * Every word is capitalised, so a method that treats a capital as a signal
 * read those as organisations and put "AGR Unique Ref", "Cough Assist Therapy
 * Devices" and "Hong Kong SCR Rightsizing" on cards as names to write to.
 *
 * Where nearly every word is capitalised, the capital carries no information
 * at all, so nothing is claimed. Better an empty field than a confident
 * wrong one.
 */
function looksTitleCase(fragment) {
  const words = String(fragment).split(/\s+/).filter((w) => /^[A-Za-z]/.test(w));
  if (words.length < 4) return false;
  const caps = words.filter((w) => /^[A-Z]/.test(w)).length;
  return caps / words.length > 0.72;
}

export function namedOrgs(text) {
  const str = String(text || "");
  const found = [];
  // One to five capitalised words, allowing &, 'and', hyphens and apostrophes
  // inside a name, which is how these companies are actually written.
  // A full stop may sit INSIDE a name ("St.Modwen") but never bridges one:
  // the period is only consumed when a letter follows it immediately. Without
  // that, "...Transmission. Civils at Walpole" was read as the single
  // organisation "National Grid Electricity Transmission. Civils", which is
  // not a company and would have gone onto a card as if it were.
  const WORD = String.raw`[A-Z][A-Za-z&''’-]*(?:\.[A-Za-z][A-Za-z&''’-]*)*`;
  const re = new RegExp(String.raw`\b(${WORD}(?:\s+(?:${WORD}|and|&|of|de|la|van|der))*)\b`, "g");
  for (const m of str.matchAll(re)) {
    let words = m[1].split(/\s+/).filter(Boolean);
    // Trim leading filler: "The OCU Utility Services" -> "OCU Utility Services".
    while (words.length && NOT_A_NAME.has(words[0].toLowerCase())) words.shift();
    // Trim trailing filler and connectives left dangling by the trim above.
    while (words.length && (NOT_A_NAME.has(words[words.length - 1].toLowerCase()) || /^(and|&|of|de)$/i.test(words[words.length - 1]))) words.pop();
    if (!words.length || words.length > 5) continue;
    const name = words.join(" ");
    if (name.length < 3) continue;

    /**
     * The company word need not be last. "Defence Construction Canada" ends in
     * a country, so the tail test refused it and the card named nobody at all
     * for a $1.85bn notice. A narrower set is accepted anywhere in the run —
     * narrow on purpose, so "National Capital Region" and "Hinkley Point C"
     * still name nobody.
     */
    const bare = (w) => w.replace(/[.]$/, "");
    const tailed = COMPANY_TAIL.test(bare(words[words.length - 1]))
                || (words.length > 1 && words.some((w) => COMPANY_INSIDE.test(bare(w))));
    // A single word only counts when it carries a company tail of its own,
    // which "Hochtief" does not and "Balfour Beatty" does not need. And a
    // single word that IS the generic tail — "Civils", "Services", "Group" —
    // is a noun somebody used in a sentence, not anybody's name.
    if (words.length === 1 && !tailed) continue;
    if (words.length === 1 && COMPANY_TAIL.test(words[0].replace(/[.]$/, ""))) continue;

    // In Title Case the capital means nothing, so neither test below means
    // anything either. Checked for both branches, including the company-tail
    // one: "Provision of Associated Services" ends in a tail word.
    const near = str.slice(Math.max(0, m.index - 60), Math.min(str.length, m.index + m[1].length + 60));
    if (looksTitleCase(near)) continue;

    if (!tailed && !APPOINTMENT_NEAR.test(near)) continue;
    if (!found.some((f) => f.toLowerCase() === name.toLowerCase())) found.push(name);
  }
  return found.slice(0, 6);
}

/**
 * THE DATE, AND THE REASON A MISSED ONE IS WORSE THAN A MISSED SIGNAL.
 *
 * An open notice is only an opportunity until its deadline, after which it is
 * a history lesson that still occupies a line in the queue. Nothing here
 * recorded a date, so a notice with eleven days left looked identical to one
 * that closed in March — and the queue, sorted by score, would happily put the
 * closed one first.
 *
 * Read conservatively: a date is only taken when a deadline word stands near
 * it, because a published date and a closing date are not the same thing and
 * inventing the difference is worse than leaving the field empty.
 */
const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec";
const DEADLINE_WORD = /(deadline|closing date|closes?|close of|expir\w*|no later than|not later than|by no later|submission(s)? (by|due)|due by|last date|participation|tenders? must|bids? must|responses? by)/i;

/**
 * An event is a date too, and missing it costs the same as missing a deadline.
 *
 * "Public drop-in 27 October" and "deadline for participation 31 October" are
 * both a day on which the opportunity changes state, and both are useless the
 * day after. The kind is kept separate because what you do about them differs:
 * one you answer in writing, the other you attend.
 */
const EVENT_WORD = /(event|drop[- ]?in|open day|exhibition|session|briefing|webinar|meet[- ]the[- ]buyer|supplier day|takes place|will be held|runs (from|until)|on site at)/i;

const DATE_PATTERNS = [
  // 31 October 2026, 31 Oct 2026, 31st October 2026
  new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(${MONTHS})\.?\s+(\d{4})\b`, "i"),
  // October 31, 2026
  new RegExp(String.raw`\b(${MONTHS})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`, "i"),
  /\b(\d{4})-(\d{2})-(\d{2})\b/,
  /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/,
];

/** One date out of a fragment, or nothing. Day-first, because this is the UK. */
function firstDate(fragment) {
  let best = null;
  for (const re of DATE_PATTERNS) {
    const m = re.exec(fragment);
    if (!m) continue;
    let at = null;
    if (/^\d{4}-/.test(m[0])) at = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
    else if (m[0].includes("/")) at = Date.parse(`${m[3]}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}T00:00:00Z`);
    else at = Date.parse(`${m[0].replace(/(st|nd|rd|th)/gi, "")} UTC`);
    if (!at || Number.isNaN(at)) continue;
    // The one that appears EARLIEST in the fragment, since the fragment
    // starts immediately after the word that introduced it.
    if (!best || m.index < best.index) best = { at, text: m[0], index: m.index };
  }
  return best;
}

export function extractDeadline(text) {
  const str = String(text || "");

  /**
   * READ FORWARD FROM THE WORD, NOT OUTWARD FROM THE DATE.
   *
   * THE BUG THIS REPLACES, WHICH WAS WORSE THAN NO DATE AT ALL. The first
   * version found every date and kept the first one with a deadline word
   * anywhere within ninety characters either side. Given a real award notice
   * — "Period 2026-10-26 to 2028-03-15. Closing date 2026-10-31." — it
   * returned 26 October: the contract START date, because "Closing date"
   * happened to sit within the window AFTER it. A watcher that reports the
   * wrong date confidently is worse than one that reports none, because the
   * wrong one gets written into a letter.
   *
   * English puts the date after the phrase that introduces it. So find the
   * phrase, then read forward from it, and only look backwards when nothing
   * follows — which is the "31 October — deadline for responses" case.
   */
  const words = [[DEADLINE_WORD, "deadline"], [EVENT_WORD, "event"]];
  const found = [];
  for (const [re, kind] of words) {
    const scan = new RegExp(re.source, "gi");
    for (const m of str.matchAll(scan)) {
      const after = firstDate(str.slice(m.index + m[0].length, m.index + m[0].length + 80));
      if (after) { found.push({ at: after.at, text: after.text, kind, where: m.index }); continue; }
      const beforeText = str.slice(Math.max(0, m.index - 40), m.index);
      const before = firstDate(beforeText);
      if (before) found.push({ at: before.at, text: before.text, kind, where: m.index });
    }
  }
  if (!found.length) return null;

  // A deadline outranks an event: it is the one that ends the opportunity
  // rather than merely passing. Otherwise, whichever was introduced first.
  found.sort((a, b) => (a.kind === b.kind ? a.where - b.where : a.kind === "deadline" ? -1 : 1));
  const { at, text: when, kind } = found[0];
  return { at, text: when, kind };
}

/**
 * A SOURCE URL THAT NEEDS TODAY'S DATE IN IT.
 *
 * The procurement APIs are not feeds — they are windowed queries, and several
 * refuse a request with no window at all. A static string cannot express
 * "notices published in the last week", so the source file would have had to
 * be edited by hand every Monday, which means it would have been edited once.
 *
 *   {{date:-7}}   seven days ago, as 2026-10-12
 *   {{date:0}}    today
 */
export function resolveUrl(url) {
  return String(url || "").replace(/\{\{date:(-?\d+)\}\}/g, (_, d) => {
    const t = new Date(Date.now() + Number(d) * 86400000);
    return t.toISOString().slice(0, 10);
  });
}

/**
 * EVERY URL A SOURCE WILL ACTUALLY BE ASKED FOR.
 *
 * One source, one URL, almost always. The exception is a source that names the
 * notices it watches: {{notice}} in its address and a notices array beside it,
 * which becomes one exact request per entry and is the only reliable way to
 * watch an open-ended market.
 *
 * WHY THIS IS A FUNCTION AND NOT TWO COPIES OF A LINE. The sweep learned to
 * expand the watchlist and the check tool did not, so the check fetched the
 * address with {{notice}} still in it, got a 404 from a URL nobody would ever
 * request, and reported the watchlist broken on a run where it was fine. A
 * diagnostic that disagrees with the thing it diagnoses is worse than no
 * diagnostic: it sends you to fix what is already working. Both callers now
 * ask this, so neither can drift from the other again.
 */
export function noticeTargets(src) {
  const list = src && Array.isArray(src.notices) ? src.notices.filter((x) => String(x || "").trim()) : [];
  if (!list.length) return [resolveUrl(src && src.url)];
  return list.map((id) =>
    resolveUrl(String(src.url).replace(/\{\{notice\}\}/g, encodeURIComponent(String(id).trim()))));
}

/**
 * IS THERE ACTUALLY A CONSTRUCTION SITE IN IT?
 *
 * THE FLOOD THIS ANSWERS, FROM THE SECOND LIVE RUN. The sector gate cut Find
 * a Tender from 70 notices to 13, which looked like success until you read the
 * thirteen: every one was a Hinkley Point B decommissioning call-off. A
 * radioactive laundry service. PPE lease and scaffold monitoring. Fire doors
 * and fire dampers. LOLER and PSSR statutory inspections. Facilities
 * management. Health physics monitors.
 *
 * All thirteen matched the renewables sector, correctly, because "nuclear" is
 * in it. All thirteen were genuine contract awards. And not one of them has a
 * construction site, a workforce to house or a compound to establish — they
 * are operational services at a station being taken apart over twenty years.
 *
 * The sector answers "is this our industry". It does not answer "is there
 * anything here to build", and on a procurement portal — where every framework
 * call-off a nuclear site makes is published — that second question is the one
 * that matters. A trade press editor asks it for us; a portal does not.
 *
 * So a source may demand evidence of construction. Deliberately generous:
 * anything that puts people and plant on a site for a period counts, including
 * demolition and decommissioning WORKS, because those need an establishment
 * too. What it refuses is the supply of a thing or the provision of a service
 * to a site that already exists.
 */
export const WORKS = [
  /\b(construction|constructing|civils|civil engineering|groundworks?|earthworks?|enabling works|infrastructure works|temporary works|site establishment|site set[- ]?up)\b/i,

  // EPC HAD TO BE QUALIFIED. Bare \bEPC\b also means Energy Performance
  // Certificate, which every council in the country buys for its housing
  // stock, so it was admitting a steady stream of certificates as though they
  // were turnkey contracts.
  /\b(design and build|\bD&B\b|EPC (contract|contractor|works|delivery)|engineer,? procure|turnkey|balance of plant)\b/i,

  /\b(overhead line|\bOHL\b|cable (installation|laying|route|pulling|jointing)|trenching|ducting|horizontal directional drill)/i,
  /\b(substation|switchgear|converter station)\b[^.]{0,40}\b(construction|civil|works|build|erection|install|upgrade|replacement|refurbish|extension|rebuild)/i,

  // "Foundations" alone is a charity. Piling is not.
  /\b(piling|piled|bored pile|sheet pile|(pile|concrete|turbine|tower) foundations?)\b/i,
  /\b(reinstatement|demolition|dismantl\w+|decommissioning works|tunnel\w*|shaft sinking|access (road|track)|haul road)\b/i,

  // INSTALLATION AND COMMISSIONING BOTH NEEDED A NOUN. "Supply and
  // installation of desktop computers" is not site work, and in the public
  // sector "commissioning" overwhelmingly means buying a service — adult
  // social care, mental health, children's services — not energising plant.
  /\b(erection|earthmoving|mobilis(ation|ing)\b|remediation works|refurbishment works|upgrade works|replacement works)\b/i,
  /\b(plant|equipment|substation|switchgear|turbine|module|cable|mechanical|electrical|M&E) (installation|commissioning)\b/i,
  /\b(pre|cold|hot)[- ]?commissioning\b/i,

  // ACCOMMODATION NEEDED A SITE IN FRONT OF IT. Bare "accommodation" is how
  // "travel and accommodation booking" reached the queue — a staff travel
  // contract read as a worker village. What this business does is the
  // temporary estate on a construction site, so the word only counts when
  // something says that is what it is.
  /\b(worker|workers|workforce|site|temporary|construction|operatives?|contractors?)[- ]?(accommodation|village|camp|lodge|housing|cabins?)\b/i,
  /\baccommodation (village|camp|units?|blocks?|modules?|compound)\b/i,
  /\b(compounds?|welfare (facilities|units|cabins?)|temporary (power|fencing|services|utilities)|hoardings?|scaffolding erection)\b/i,

  /\b(main works|principal contractor|works packages?|build contract|construction contract|framework for (construction|civils|works))\b/i,
  /\b(work|works|construction|building|site works)\s+(starts?|started|begins?|began|commenc\w+|under ?way)\b/i,

  // "Extension" alone is a CONTRACT extension far more often than a railway
  // one, and a contract extension is paperwork, not a site.
  /\b(metro|rail|railway|line|runway|platform|network|route|tunnel|building|station|pier|quay) extension\b/i,
  /\b(redevelopment|widening|electrification|dualling|realignment|new build|newbuild)\b/i,
];

/**
 * WHAT THIS BUSINESS WILL NEVER DO, SAID OUT LOUD.
 *
 * WHY A LIST LIKE THIS IS NEEDED AT ALL. The sector gate asks "is this our
 * industry" and the works gate asks "is there anything to build". Both are
 * about the SCHEME. Neither asks what is actually being bought, and on a
 * procurement portal that is the question that matters: a council buying
 * agency staff, laptops, legal advice or school meals will never be a
 * customer for a site compound, however the words land.
 *
 * Deliberately narrow, and only the unambiguous cases. Catering, security,
 * waste, furniture and connectivity all appear in this business's own scope on
 * a site, so none of them is listed — excluding them would cost real signals
 * to save a little noise, which is the wrong trade. These are the categories
 * that cannot be ours under any reading.
 */
/**
 * THE CONTRACT HUNT: a notice that is buying what this company sells.
 *
 * TWO DIFFERENT HUNTS SHARE THESE FEEDS. The demand hunt looks for a PROJECT
 * that will need a temporary estate, which is why it is gated on sector and on
 * whether there is anything to build. The contract hunt looks for a CONTRACT
 * already out to tender for welfare, cabins, site accommodation or site
 * establishment — work ETABLIX could bid or support.
 *
 * Vico Homes' "Site Cabins and Welfare Services" is the case that proved the
 * difference. Run through the demand classifier it scores hasWorks TRUE and
 * notOurs FALSE and then dies on sectors: [] — a social landlord in Wakefield
 * is in none of the six sectors, correctly, because there is no transmission
 * project behind it. The demand gate was right and the notice was still one to
 * read.
 *
 * SO THE SCOPE IS THE GATE. These patterns are the only thing admitting a
 * notice that matches no sector, so they carry the whole weight and are
 * deliberately narrow: every one of them is anchored to a site or to
 * construction. That is the lesson the WORKS list already learned the
 * expensive way — bare "accommodation" is how a staff travel contract reached
 * the queue as though it were a worker village — and it matters more here,
 * because in the public sector "accommodation" overwhelmingly means housing,
 * supported living or asylum placement, none of which is a construction site.
 *
 * NOT_OURS still applies and is checked first, so nothing in this list can
 * readmit a travel booking or a social care placement.
 */
/**
 * TWO WORDS THIS FILE READ AS SOMETHING THEY ARE NOT.
 *
 * Both were found in the live queue on 11 December 2026 and both are the same
 * mistake: a word that is decisive in our industry and ordinary in another.
 *
 * 1. "TRANSMISSION" IS NOT ONLY ELECTRICITY. Telecoms has transmission
 *    systems, transmission equipment and transmission networks, and the grid
 *    pattern matched the bare word — so a fibre optic transmission system was
 *    filed under Grid and power. Tightening the word itself would lose the
 *    real ones: "transmission network upgrade" is how an electricity notice
 *    reads too. So the word still matches and a telecoms marker VETOES it,
 *    which is the only form that keeps both answers right.
 *
 * 2. ESTABLISHING A QUALIFICATION SYSTEM IS NOT AN AWARD. Under the Utilities
 *    Contracts Regulations 2016 a utility may run a qualification system —
 *    a standing list suppliers join — and the notice that opens one says
 *    "appointed" and names suppliers. The award trigger fired on it at weight
 *    3, the heaviest in the file, and an award is supposed to mean somebody
 *    has won work and will need a compound. Joining a list is not winning
 *    work: no scheme, no site, no date.
 *
 *    A CALL-OFF FROM ONE IS STILL AN AWARD, and that is the line this draws.
 *    The veto is on establishing or joining the system, never on work let
 *    through it.
 */
/**
 * WHERE THE WORK IS, WHICH NOTHING ASKED UNTIL NOW.
 *
 * An audit of 300 queued items on 11 December 2026 found 180 useless, and
 * 144 OF THOSE 180 — 48% of the entire queue — were a single reason:
 * overseas. A data centre in Melbourne, a mine in Senegal, a converter in
 * Neuss, an IPO in Stockholm. Every one correctly identified as a real project
 * in a real sector, and none of them work this company can reach.
 *
 * There was no territory filter of any kind. Not a weak one — none. The
 * registration schema has had a `territories` field since the engine was
 * built and nothing ever read it.
 *
 * THE RULE IS DELIBERATELY ASYMMETRIC. A UK marker WINS. An overseas word only
 * decides when nothing places the work in these islands, because the projects
 * that matter most read exactly like the ones that do not: "Sumitomo Electric
 * in Scotland", "Siemens Energy in Newcastle", a Korean contractor on a Welsh
 * substation. Filtering on a foreign company name would throw away the best
 * entries in the file.
 */
export const UK_MARKERS = [
  /\b(UK|U\.K\.|United Kingdom|Britain|British|GB)\b/,
  /\b(England|English|Scotland|Scottish|Wales|Welsh|Northern Ireland|Ulster)\b/i,
  /\bIreland\b|\bIrish\b|\bRepublic of Ireland\b/i,
  /£\s?\d|\bGBP\b|\bpence\b|\bsterling\b/i,
  // Bodies and schemes that exist only here.
  /\b(National Grid|Ofgem|National Highways|Network Rail|SSEN|SP Energy|UK Power Networks|Northern Powergrid|Transport for Wales|Transport Scotland|HS2|Sellafield|Nuclear Restoration Services|Homes England|Defence Infrastructure Organisation|\bDIO\b|\bNHS\b|\bMoD\b|Highways England)\b/i,
  /\b(county council|borough council|district council|city council|combined authority|metropolitan borough|parish council)\b/i,
  /\b(NRSWA|CDM 2015|SROH|Building Regulations|Approved Document|BS EN \d|BS \d{4})\b/i,
  // A UK postcode outward code, which nothing else looks like.
  /\b[A-Z]{1,2}\d{1,2}[A-Z]?\s?\d[A-Z]{2}\b/,
];

/**
 * Plainly somewhere else. Countries, US states and the currencies that give a
 * foreign project away even when no place is named.
 */
export const OVERSEAS = [
  /\b(Senegal|Tanzania\w*|Ghana\w*|Nigeria\w*|South Africa\w*|Zambia\w*|Botswana|Namibia|Morocc\w+|Egypt\w*|Kenya\w*)\b/i,
  /\b(Australia\w*|Melbourne|Sydney|Brisbane|Perth|New Zealand|Auckland)\b/i,
  /\b(Vietnam\w*|Dong Nai|China|Chinese|Japan\w*|Korea\w*|India|Indian|Bihar|Singapore\w*|Malaysia\w*|Indonesia\w*|Thailand|Philippines|Philippine|Taiwan\w*)\b/i,
  /\b(Germany|German|Neuss|Leipzig|Berlin|Munich|Frankfurt|Leverkusen|Hamburg|Cologne|Netherlands|Dutch|Amsterdam|Rotterdam|Belgium|Belgian|Sweden|Swedish|Stockholm|Norway|Norwegian|Denmark|Danish|Copenhagen|Esbjerg|Finland|Finnish|Poland|Polish|Gdansk|Gdynia|Spain|Spanish|Madrid|Barcelona|Bilbao|Portugal|Portuguese|Italy|Italian|Milan|Rome|France|French|Paris|Dunkirk|Austria|Switzerland|Swiss|Greece|Greek|Turkey|Turkish|Romania|Romanian|Hungary|Czech|Slovakia|Bulgaria|Croatia|Serbia|Estonia|Latvia|Lithuania)\b/i,
  /\b(Canada|Canadian|Toronto|Ontario|Quebec|Alberta|Mexic\w+|Brazil\w*|Chile\w*|Peru|Argentin\w+|Colombia\w*)\b/i,
  /\b(Saudi|UAE|Dubai|Abu Dhabi|Qatar\w*|Kuwait\w*|Oman|Bahrain|Israel\w*|Jordan)\b/i,
  // US states, and the counties and cities that appear in these wires. Names
  // this country also uses — Richmond, Portland, Austin, Phoenix — are left
  // out on purpose: each is a town or a company here as well as there.
  /\b(Ohio|Pennsylvania|Texas|Virginia|Georgia|Arizona|Nevada|Oregon|Iowa|Nebraska|Wisconsin|Michigan|Illinois|Indiana|Missouri|Kansas|Oklahoma|Louisiana|Alabama|Mississippi|Tennessee|Kentucky|Carolina|Maryland|Massachusetts|Connecticut|Minnesota|Montana|Dakota|Idaho|Utah|Wyoming|Colorado|Florida|Arkansas|Alaska|Hawaii|New Jersey|Delaware|Vermont)\b/,
  /\b(Mecklenburg|Rockdale|Rincon|Lowndes|Cameron County|Denver|Atlanta|Dallas|Houston|Chicago|Seattle|Memphis|Omaha|Abilene)\b/,
  /\b(United States|\bUSA\b|\bU\.S\.|US\s+(?:DOE|DOT|Army Corps|Treasury)|American utility|Washington DC)\b/,
  // US federal bodies, the regional grid operators and the vocabulary of US
  // land use. There is no UK body with any of these names.
  /\b(PJM|ERCOT|MISO|CAISO|NYISO|FERC|NERC|DOE)\b/,
  /\b(county commissioners|tax (?:break|abatement|increment)|zoning (?:board|approval)|rezoning)\b/i,
  /(?:\bUS)?\$\s?(?:\d|$)|\bUSD\b|€\s?\d|\bEUR\b|\bA\$\d|\bAUD\b|\bZAR\b|\bRMB\b|\byuan\b|\bzloty\b|\bkron(?:a|er)\b|\brupee\w*\b/i,
];

/**
 * NAMED FOREIGN PROJECTS AND ASSETS.
 *
 * Only what the audited 300 actually contained. A project name is a fact, not
 * a guess, and a list of projects nobody has seen in the data is a list that
 * will be wrong in a direction nothing measures.
 */
export const FOREIGN_PROJECTS = [
  /\b(Fengmiao|Zeevonk|Baltyk|Polaris Forg\w*|SWE0\d)\b/i,
];

/**
 * AMERICAN USAGE, WHICH PLACES A STORY WHEN NO PLACE IS NAMED.
 *
 * "Data center" is spelled "data centre" here. It is the single highest-yield
 * tell in the file: of the forty-five rows the audit marked not-UK that still
 * reached the queue, twenty-one carried the American spelling and eleven of
 * those named no country at all.
 *
 * It is safe only because the territory rule is asymmetric: a UK marker still
 * wins, so a London or Slough story from a publisher that spells it the
 * American way keeps its place.
 */
export const AMERICAN_USAGE = [
  /\bdata centers?\b/i,
  /\b(defense|aluminum)\b/i,
  /\bfiles? for\b[^.]{0,30}\b(permit|development|rezoning|phase|lease)\b/i,
  /\b\d+(?:\.\d+)?[- ]acre\b/i,
];

/**
 * Fold accents, so a Polish or an Irish place name matches the plain spelling
 * a pattern is written in. Baltyk for Baltyk, Iarnrod for Iarnrod.
 */
export const fold = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .replace(/[ø]/g, "o")
    .replace(/[Ø]/g, "O")
    .replace(/[æ]/g, "ae")
    .replace(/[đĐ]/g, "d");

/**
 * A FEED THAT TRUNCATES ITS TITLES DEFEATS EVERY WHOLE-WORD PATTERN.
 *
 * This was the real reason the territory gate missed so much, and no number of
 * extra country names would have fixed it. Three of the rows read "outside
 * Rockdal", "campus in Mecklen", "project in Mel" — the place IS named and the
 * last letters are gone, so \bRockdale\b cannot match text that does not
 * contain Rockdale.
 *
 * So the final word of a title that stops mid-sentence is also tested as a
 * PREFIX of a known foreign place. FIVE characters is the floor. "Rockdal" and
 * "Mecklen" are seven and unambiguous; "Mel" is three and would equally begin
 * Melbourne, Melksham and a surname, so that row is left to the
 * American-spelling test, which identifies it on "data center" instead.
 */
export const PLACE_NAMES = [
  "Rockdale", "Mecklenburg", "Melbourne", "Leverkusen", "Lowndes", "Fengmiao",
  "Zeevonk", "Netherlands", "Germany", "Australia", "Malaysia", "Malaysian",
  "Indonesia", "Singapore", "Massachusetts", "Pennsylvania", "Connecticut",
  "Minnesota", "Mississippi", "Tennessee", "Oklahoma", "Nebraska", "Wisconsin",
  "Michigan", "Virginia", "Arizona", "Colorado", "Denver", "Atlanta",
  "Chicago", "Houston", "Seattle", "Memphis", "Abilene",
];

/** Does a truncated title end in the first letters of a foreign place? */
export function truncatedPlace(text) {
  const t = fold(text).trim();
  if (!t || /[.!?"')\]]$/.test(t)) return false;
  const last = (t.split(/[\s,:;–—-]+/).pop() || "");
  if (last.length < 5 || !/^[A-Za-z]+$/.test(last)) return false;
  const lower = last.toLowerCase();
  return PLACE_NAMES.some((n) => n.length > last.length && n.toLowerCase().startsWith(lower));
}

/**
 * Is this work outside the territories this company can serve?
 *
 * A UK or Irish marker anywhere wins, so a foreign company building here keeps
 * its place. Only text that names somewhere else AND places nothing here is
 * refused.
 */
export function isOverseas(text) {
  const t = String(text || "");
  if (!t) return false;
  if (UK_MARKERS.some((p) => p.test(t))) return false;
  const f = fold(t);
  if (OVERSEAS.some((p) => p.test(t) || p.test(f))) return true;
  if (FOREIGN_PROJECTS.some((p) => p.test(f))) return true;
  if (AMERICAN_USAGE.some((p) => p.test(t))) return true;
  return truncatedPlace(t);
}

/**
 * A COMPANY BUYING A COMPANY IS NOT A PROJECT.
 *
 * Eleven of the 180 were acquisitions, financial closes, an IPO, a debt
 * facility and a sponsored post. Two of them fired the AWARD trigger on the
 * word "appoints" — "Fiber firm appoints former Vodafone UK chief" is a PERSON
 * taking a JOB, and the heaviest trigger in the file read it as a contractor
 * winning work.
 */
/**
 * AN EQUIPMENT ORDER IS NOT A CONSTRUCTION PROJECT.
 *
 * Measuring the territory gate against the real 300 showed its misses were
 * not a territory problem at all. Forty-seven of them were manufacturers
 * announcing orders — "Vestas lands 292MW Romanian turbine deal", "Enercon
 * secures 193MW turbine deal", "OX2 signs framework agreement with Trina".
 *
 * There is no compound in a turbine order. The factory is somewhere else, the
 * site may not be consented, and the announcement is a sales figure. Adding
 * forty more country names would have caught some of these by accident and
 * taught the file nothing; this names what they actually are.
 */
export const EQUIPMENT_ORDER = [
  /\b(wins?|won|lands?|secures?|signs?|bags?)\b[^.]{0,40}\b\d+\s?(MW|GW|MWh|GWh)\b[^.]{0,30}\b(deal|order|contract|agreement|supply)\b/i,
  /\b(turbine|panel|module|cell|battery|transformer|cable|switchgear|inverter)\b[^.]{0,20}\b(deal|order|supply (deal|contract|agreement))\b/i,
  /\b(signs?|secures?)\b[^.]{0,30}\b(framework agreement|supply agreement|offtake|\bPPA\b|power purchase)\b/i,
  /\b(preferred supplier|supply contract) (for|of)\b[^.]{0,30}\b(turbines?|panels?|modules?|cables?)\b/i,
];

/** A manufacturer's order announcement rather than a site to establish. */
export const isEquipmentOrder = (text) => EQUIPMENT_ORDER.some((p) => p.test(String(text || "")));

export const CORPORATE_NEWS = [
  /\b(acquires?|acquisition|acquired|buys|bought|takeover|merges?|merger|divests?|sells its (stake|business)|stake in)\b/i,
  /\b(financial close|refinanc\w+|\bIPO\b|flotation|lists on the|bond issue|debt facility|credit facility|equity raise|fundrais\w+|secures \$?\d+\w* in (debt|funding|financing))\b/i,
  /\b(full[- ]year|half[- ]year|quarterly) results\b|\b(revenue|profit|turnover|order book|backlog) (up|down|rises?|falls?|grew|climbs?)\b/i,
  /\bsponsored\b\s*:/i,
  // A person taking a job. "Appoints" is the trap: it is also the award word.
  /\bappoints?\b[^.]{0,40}\b(chief|CEO|CFO|COO|director of|head of|president|chair(man|woman)?|managing director|board member)\b/i,
  /\b(joins|steps down|retires|succeeds)\b[^.]{0,30}\b(as|from)\b[^.]{0,30}\b(chief|CEO|CFO|director|head of)\b/i,
  /**
   * APPOINTING A *FORMER* SOMEBODY IS ALWAYS A PERSON.
   *
   * "Fiber firm Exa Infrastructure appoints former Vodafone UK chief" reached
   * the queue even with the rule above, because the feed cut the title off at
   * "...Vodafone UK ch" and the job title the rule looks for was not in the
   * text. The word that survived truncation is "former", and a contractor is
   * never appointed a former anything.
   */
  /\bappoints?\b[^.]{0,45}\b(former|ex-|interim)\b/i,
  /\b(reshuffles?|shakes? up)\b[^.]{0,30}\b(leadership|board|exec\w*|team)\b/i,
  /\b(reaches|reached|takes|taken)\b[^.]{0,25}\b(FID|final investment decision)\b/i,
  /\bsells?\b[^.]{0,40}\b(facility|facilities|site|portfolio|asset|royalt\w+|interest)\b/i,
  /\bapproves?\b[^.]{0,25}\b[$£€]?\d+\w*\s+(investment|spend|funding)\b/i,
];

/** Corporate or financial news rather than a procurement. */
export const isCorporateNews = (text) => CORPORATE_NEWS.some((p) => p.test(String(text || "")));

/**
 * A SERVICE CONTRACT WITH NO SITE TO ESTABLISH.
 *
 * Of the seventeen marked "no physical works", these are the shapes a pattern
 * can be trusted to recognise: professional services and advice, a term
 * maintenance or response framework, a membership, a software agreement, and
 * the supply of a two-person team.
 *
 * THE OTHER SEVEN ARE NOT ENCODED, deliberately. A grandstand roof
 * replacement and a cliff stabilisation ARE physical works; the audit's
 * verdict on them is that they are too small to carry a compound worth
 * specifying, and that is a judgement about size, not a shape a regex can
 * read. Guessing at it would start refusing real work.
 */
export const NO_SITE_SERVICE = [
  /\b(professional services|specialist advice|advisory services|consultancy (framework|services|agreement))\b/i,
  /**
   * A FRAMEWORK TITLE PUTS WORDS BETWEEN THE SERVICE AND THE WORD FRAMEWORK.
   *
   * This pattern required the two to be adjacent, so it read "Waste Services
   * Framework" and missed "Highway Waste Services Framework_2026" and "Autumn
   * Response Teams Framework" — three of the eleven survivors were this one
   * bug, not three separate judgements.
   *
   * The words allowed in between are an explicit short list rather than
   * \w+{0,2}, because "Emergency Response CIVILS Works Framework" is works
   * with a compound and a wildcard would have started refusing it.
   */
  /\b(maintenance|response|term service|highway\w*|waste|grounds|cleansing|facilities)\b(?:\s+(?:Teams?|Services?|Waste|Repairs?|Response|Maintenance)){0,2}\s+(framework|services framework)(?=[\s_\d]|$)/i,
  /\b(membership|subscription)\b[^.]{0,30}\b(programme|agreement|scheme)\b|\bEPRI\b/i,
  /\b(software|licence|licensing|system) (agreement|framework|contract)\b/i,
  /\bagreement creation\b/i,
  /\b\d+[- ]person\b[^.]{0,30}\b(team|crew|gang)\b/i,
  // A regulatory or economic submission. No site exists at any point.
  /\b(price control|regulatory (framework|determination|submission)|business plan submission)\b/i,
  // Support services for people, let on a construction-style framework.
  /\brough sleep\w*\b|\b(partnership delivery|support services|outreach) framework\b/i,
  // Buying goods, not having them installed.
  /\bsupply (?:and delivery )?of\b[^.]{0,35}\b(equipment|consumables|materials|\bPPE\b|furniture|signage)\b/i,
  // Finding out what is in the ground is advice, not groundworks.
  /\b(ground investigation|site investigation|technical surveys?|topographical? surveys?|\bGI\b and\b)/i,
];

/**
 * WORKS THAT NEVER CARRY A COMPOUND WORTH SPECIFYING.
 *
 * The previous note on NO_SITE_SERVICE said seven rows were left unencoded
 * because the audit's objection to them was SIZE, and size is not a shape a
 * pattern can read. That was half right. Re-reading them, the property they
 * share is not size but SHAPE: works confined to one element of one existing
 * building, or one small discrete structure. A roof replacement is a scaffold
 * and two cabins whether the building is a village hall or a distribution
 * shed; a solar carport, a bus shelter, a mobility hub and a charging bay are
 * the same job at any value. There is nothing to specify, procure and
 * demobilise, so there is nothing here for this company at any size.
 *
 * East Cliff Stabilisation Works is STILL NOT ENCODED and is the honest
 * remainder: coastal stabilisation is major civils with a working platform, a
 * compound and a marine interface. The audit's objection to it is that this
 * one is small, and that remains a judgement about size. Refusing it would
 * mean refusing the slope and retaining-wall works that are real prospects.
 */
export const SINGLE_ASSET_WORKS = [
  /\b(re-?roof\w*|roof|cladding|window|curtain wall|fenestration|lift|boiler|heating|rewir\w*|render|facade|façade)\b[^.]{0,20}\b(replacement|renewal|refurbishment|upgrade|works|installation)\b/i,
  /\b(replacement|renewal|refurbishment|upgrade) (?:of|to)\b[^.]{0,30}\b(roofs?|cladding|windows?|lift|boiler|pavilion|grandstand|changing rooms?|toilet block)\b/i,
  /\b(carports?|canopy|canopies|cycle (?:shelter|store)s?|bin stores?|bus shelters?|pavilions?|grandstands?|kiosks?|toilet blocks?|mobility hubs?|public conveniences?)\b/i,
  /\b(?:EV|electric vehicle)\b[^.]{0,20}\bcharg\w+|\bcharging (?:scheme|points?|infrastructure|bays?|hub)\b/i,
  /\b(on-?site renewables?|rooftop solar|solar (?:carport|canopy|panels? on|PV on))\b/i,
  // A single trade package or a single structural element let on its own.
  /\b(scaffolding|gabion|fencing|hoarding|line marking|street lighting)\b[^.]{0,30}\b(?:works?|package|contract|supply)\b|\b(?:sublot|sub-lot)\b[^.]{0,40}\b(gabion|scaffold\w*|fencing)\b/i,
];

/** Works with no temporary estate to establish, whatever the value. */
export const isSingleAssetWorks = (text) => SINGLE_ASSET_WORKS.some((p) => p.test(String(text || "")));

/**
 * TRADE PRESS THAT IS NOT ABOUT A PROJECT AT ALL.
 *
 * Eleven of the survivors the audit had filed under "not UK" were nothing of
 * the kind — they were a job advert, a conference tie-up, an awards shortlist,
 * a webinar trailer, an explainer, an aggregate market statistic and a trade
 * body's press release. Refusing them on a territory rule would have been the
 * right outcome reached by a wrong reason, and a wrong reason is what fails
 * later on a story that genuinely is British.
 */
export const TRADE_PRESS = [
  /\b(is recruiting|is hiring|now hiring|job vacanc\w+|we are recruiting|apply now)\b/i,
  /^\s*(Why|How|What|When|Where)\b/,
  /\b(podcast|webinar|white ?paper|Q&A|opinion piece|roundtable|explainer)\b|\bStudio\s?:/i,
  /\bjoins forces with\b[^.]{0,40}\b(event|show|expo|conference|awards?|summit)\b/i,
  /\bamong \d{1,3}\b/i,
  /\b(shortlist|finalists|winners|entries)\b[^.]{0,15}\b(announced|revealed|named|open)\b/i,
  /\b\d{2,}\s+global\b|\bglobal\b[^.]{0,25}\b(revenues?|market|projects)\b/i,
  /\bissues?\b[^.]{0,15}\bwarning over\b|\bcalls on (?:the )?government\b|\bresponds to (?:the )?consultation\b/i,
  /\blaunches\b[^.]{0,30}\b(prefabricated|modular|range|product|platform|service offering)\b/i,
];

/** Trade-press copy with no procurement behind it. */
export const isTradePress = (text) => TRADE_PRESS.some((p) => p.test(String(text || "")));

/** A service contract with nothing to establish on the ground. */
export const isNoSiteService = (text) => NO_SITE_SERVICE.some((p) => p.test(String(text || "")));

export const TELECOMS = [
  /\b(fibre|fiber)[- ]?optic\b|\bdark fibre\b|\bFTTP\b|\bFTTC\b/i,
  /\b(telecom\w*|telephony|broadband|cellular|mobile network|radio access|RAN\b)/i,
  /\b(microwave|satellite|VSAT|SDH|PDH|DWDM|WDM|backhaul|fronthaul)\b/i,
  /\b(5G|4G|LTE)\b|\bbase stations?\b|\bmast sharing\b/i,
  /\b(data|voice) transmission\b|\btransmission (equipment|media)\b/i,
];

/** Telecoms language present, which vetoes a grid match made on an ambiguous word. */
export const isTelecoms = (text) => TELECOMS.some((p) => p.test(String(text || "")));

/**
 * Grid words that are only decisive in an electricity context. Every other
 * word in the grid pattern — substation, HVDC, kV, pylon, DNO — belongs to
 * electricity and nothing else, so none of them is vetoable.
 */
export const AMBIGUOUS_GRID = /\btransmission\b|\bhigh[- ]voltage\b|\bnetwork operator\b/i;

/** Unmistakably electricity, so a telecoms word nearby changes nothing. */
export const PLAINLY_ELECTRICAL = /\b(substation|switchyard|converter station|overhead line|\bOHL\b|pylon|grid connection|national grid|HVDC|\d{2,3}\s?kV\b|electricity network|interconnector|distribution network operator|\bDNO\b|SSEN|SP Energy|Ofgem|electricity transmission|power transmission)\b/i;

/**
 * A notice establishing or joining a qualification system or a dynamic
 * purchasing system. Not an award. A call-off let THROUGH one still is.
 */
export const QUALIFICATION_SYSTEM = [
  // BOTH WORD ORDERS, which is the third time this fortnight a pattern has
  // matched only the one the author happened to write. "Opening of a dynamic
  // purchasing system" puts the verb first; "a qualification system is being
  // established" puts it last. holds-contracts in positionguard.js had the
  // identical gap on 2 December.
  /\b(establish\w*|setting up|opening|open(?:s|ing)? of|launch\w*|creation of|notice of the establishment)\b[^.]{0,40}\b(qualification system|dynamic purchasing system|\bDPS\b|supplier list|approved list)\b/i,
  /\b(qualification system|dynamic purchasing system|supplier qualification)\b[^.]{0,60}\b(establish\w*|open|opens|opening|join|joining|admission|register|application)\b/i,
  /\bqualification system notice\b|\bsupplier qualification system\b/i,
];

/** Is this the opening of a standing list rather than work being let? */
export function isQualificationSystem(text) {
  const t = String(text || "");
  if (!t) return false;
  // A call-off, mini-competition or work let under the system IS an award.
  if (/\b(call[- ]?off|mini[- ]?competition|awarded under|let through|further competition)\b/i.test(t)) return false;
  return QUALIFICATION_SYSTEM.some((p) => p.test(t));
}

export const CONTRACT_SCOPE = [
  // The scope named outright, with "site" in front of it.
  /\bsite (cabins?|welfare|accommodation|establishment|set[- ]?up|compounds?|security|canteen|catering|logistics)\b/i,
  /\b(construction|project) (compounds?|welfare|accommodation)\b/i,

  // Welfare and cabins, where the noun itself says temporary site estate.
  /\b(welfare (units?|facilit\w+|cabins?|blocks?)|portable (cabins?|buildings?|accommodation)|modular (cabins?|accommodation)|site offices?)\b/i,
  /\b(anti[- ]?vandal|jackleg|towable welfare)\b/i,

  // "Temporary accommodation" is the dangerous one: in a council's hands it is
  // homelessness duty under Part 7 of the Housing Act 1996. It only counts
  // with construction or a workforce attached to it.
  /\btemporary accommodation\b[^.]{0,40}\b(construction|site|works|contractor|workforce|operatives?)\b/i,
  /\b(construction|site|works|contractor)\b[^.]{0,40}\btemporary accommodation\b/i,
  /\bworkforce accommodation\b/i,

  // Catering and waste, only where something says it is on a site.
  /\b(canteen|catering|mess (room|facilit\w+))\b[^.]{0,40}\b(site|construction|compound|operatives?)\b/i,
  /\b(site|construction|compound)\b[^.]{0,40}\b(waste (management|removal|collection)|skip hire|welfare)\b/i,

  // AND THE SAME WORDS WITH THE SITE AFTER THEM, which is how a notice
  // actually reads: "Provision of welfare and cabins TO THE CONSTRUCTION
  // SITE", "Accommodation to be provided FOR THE SITE WORKFORCE". Every
  // pattern above puts the qualifier first, so both were missed.
  //
  // The anchor stays mandatory and stays narrow — construction, a compound,
  // a workforce or operatives. Bare "site" is not enough on its own here,
  // because "accommodation for site visits" is not a welfare contract and
  // this is the gate that must never admit a homelessness duty.
  /\b(welfare|cabins?|accommodation|canteen|catering|mess (room|facilit\w+)|site offices?|security|waste management)\b[^.]{0,45}\b(construction site|construction works?|site compound|compound|site workforce|workforce|operatives?|construction)\b/i,
];

/**
 * Is this notice buying what this company sells?
 *
 * Used ONLY to let a notice past the sector gate. It never admits anything
 * NOT_OURS already refused, and it never raises a score.
 */
export function isContractScope(text) {
  const t = String(text || "");
  if (!t) return false;
  return CONTRACT_SCOPE.some((p) => p.test(t));
}

/**
 * Which hunt a queued row belongs to. One queue, two classes — a second queue
 * is how a reading list dies, and these share a sweep, a fetcher and a row.
 */
export function huntOf(text) {
  return isContractScope(text) ? "contract" : "demand";
}

export const NOT_OURS = [
  /\b(travel|flight|hotel|taxi|car hire|vehicle hire|fleet) (booking|management|services?|arrangements?)\b/i,
  /\b(accommodation|travel) booking\b/i,
  /\b(recruitment|agency (staff|workers)|temporary staffing|payroll|\bHR\b|human resources) (services?|framework|agency|supply)\b/i,
  /\b(software|licences?|licensing|laptops?|desktops?|servers? (supply|refresh)|\bIT\b (support|services?|equipment)|telephony|broadband|helpdesk)\b/i,
  /\b(legal|insurance broking|audit|accountancy|actuarial|banking|treasury) services\b/i,
  /\b(medical|clinical|healthcare|pharmaceutical|dental|ambulance|patient|prosthetic|therapy) (services?|supplies|equipment|devices?)\b/i,
  /\b(social care|adult care|children'?s services|mental health|safeguarding|fostering)\b/i,
  /\b(training|e[- ]?learning|teaching|tuition|curriculum|apprenticeship delivery) (services?|provision|framework|programme)\b/i,
  /\b(stationery|printing and publishing|photocopi|postal services)\b/i,
  /\b(marketing|advertising|public relations|translation|interpreting) services\b/i,
  /\benergy performance certificate/i,

  /**
   * AN EPC CERTIFICATE AND AN EPC CONTRACTOR ARE OPPOSITE THINGS.
   *
   * "Fairhive Retrofit Assessments & EPC's" reached the queue because the
   * exclusion above spells the phrase out in full and the notice abbreviates
   * it. The abbreviation cannot simply be banned: an EPC contractor —
   * engineer, procure, construct — is one of the six sectors this business
   * exists to sell to, and "EPC contract" must keep scoring.
   *
   * What separates them is the surrounding word. A certificate is assessed,
   * surveyed, rated and lodged; a contractor builds. Both orders are matched
   * because a title puts either first.
   */
  /\b(EPC'?s?|energy performance certificate)\b[^.]{0,48}\b(assessment|survey|rating|lodg|inspector)/i,
  /\b(assessments?|surveys?|ratings?)\b[^.]{0,48}\b(EPC'?s?|energy performance certificate)\b/i,

  /**
   * TREES ARE NOT A CONSTRUCTION SITE.
   *
   * "Sectional Dismantling and Removal of 22 Lombardy Poplars" scored as works
   * because dismantling and removal are in the works list — correctly, since
   * demolition needs an establishment too. A row of poplars does not.
   *
   * Narrow on purpose: the vegetation noun must be present. Site clearance,
   * which is genuine enabling works, is untouched, and so is a framework that
   * merely happens to mention landscaping among many other things — the words
   * have to be next to each other.
   */
  /\b(trees?|poplars?|hedges?|hedgerows?|shrubs?|vegetation|woodland|arboricultur\w*)\b[^.]{0,40}\b(removal|felling|fell|surgery|pruning|maintenance|management|clearance|works|survey)\b/i,
  /\b(removal|felling|pruning|surgery|maintenance|management)\b[^.]{0,40}\b(trees?|poplars?|hedges?|hedgerows?|vegetation|woodland)\b/i,
  /\b(grounds maintenance|grass cutting|verge maintenance|arboricultural services)\b/i,
];

/** Something this business cannot sell to, whatever else the words suggest. */
export const notOurs = (text) => NOT_OURS.some((p) => p.test(text));

/** Does the text show a site with something being built, moved or taken down? */
export const hasWorks = (text) => WORKS.some((p) => p.test(text));

/** Sources are data, not code: the director edits them without a deploy. */
export function sources() {
  try {
    const list = JSON.parse(fs.readFileSync(sourcesFile(), "utf8"));
    return Array.isArray(list) ? list.filter((s) => s && s.url && s.enabled !== false) : [];
  } catch { return []; }
}


/** Stable identity for an item, so the same story does not queue twice. */
export const fingerprint = (url, title) =>
  crypto.createHash("sha256").update(`${String(url).split("#")[0]}|${String(title).trim().toLowerCase()}`).digest("hex").slice(0, 32);

/**
 * THE SAME AWARD, WRITTEN THREE DIFFERENT WAYS.
 *
 * fingerprint() is url plus the exact title, and queue() also refuses an
 * identical headline from a second source. Both are right and both are
 * defeated by the ordinary fact that two editors write the same story in
 * different words. The audited 300 held it plainly:
 *
 *   "Balfour Beatty acquires Babcock's UK rail business"
 *   "Balfour Beatty buys Babcock s rail business"
 *   "Balfour Beatty buys Babcock UK rail business"
 *
 * One transaction, three rows, three fingerprints, three reads of the same
 * thing. Six more pairs were the same failure.
 *
 * ALIASES EXIST BECAUSE THE INDUSTRY ABBREVIATES ITS OWN PROJECTS. "Galliford
 * Try lands £100m EGL4 contract" and "Galliford Try lands £95m-plus Eastern
 * Green Link 4 civils" share two words until EGL4 is expanded, and nine after.
 * Expanding them is not a trick to raise a score; it is reading the headline
 * the way a reader of this trade does.
 */
export const ALIASES = [
  [/\bEGL\s?([1-5])\b/gi, "eastern green link $1"],
  [/\bES\s?5\b/gi, "engineering stage 5"],
  [/\bSZC\b/g, "sizewell c"],
  [/\bHPC\b/g, "hinkley point c"],
  [/\bNTP\b/g, "northern trans pennine"],
  [/\bBBV\b/g, "balfour beatty vinci"],
  [/\bEKFB\b/g, "eiffage kier ferrovial bam"],
  [/\bLTC\b/g, "lower thames crossing"],
];
/*
 * ONLY PROJECT ALIASES, NOT ORGANISATION ONES. Expanding SSEN to its full name
 * added four generic words to one headline of a pair and the word "southern" to
 * a comparison where the other headline had no direction in it at all — which
 * the discriminator rule below then read as two different packages. An
 * organisation's initials are already a token both headlines can share.
 */

/** Words that carry no identity, so they must not lift a similarity score. */
const STORY_STOP = new Set(["the","a","an","and","or","for","of","to","in","on","at","by","with","from","as","its","it","is","are","be","been","over","after","into","under","new","first","next","more","than","up","out","s","o","m"]);

/**
 * The verbs two editors swap freely for one another. "Acquires" and "buys" are
 * the same event; "wins", "lands", "secures", "bags" and "picks" are the same
 * award. Keeping them would make two reports of one award look like two
 * awards, which is the error this whole function exists to prevent.
 */
const SWAPPABLE = new Set(["wins","win","won","lands","land","landed","secures","secure","secured","bags","bag","bagged","picks","pick","picked","selects","select","selected","names","name","named","appoints","appoint","appointed","awards","award","awarded","acquires","acquire","acquired","buys","buy","bought","takes","take","gets","get","clinches","chosen","hires","signs","sign","signed","confirms","confirmed","announces","announced","reveals","unveils","plans","plan","deal","deals","contract","contracts","job","jobs","project","projects","news","update","bid","bids"]);

/** Light stem: plural s only, and never on a word that ends in ss. */
const stem = (w) => (w.length >= 5 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Roman numerals the wires use for project phases, so II reads as 2. */
const ROMAN = { i: "1", ii: "2", iii: "3", iv: "4", v: "5" };

/** The identifying words of a headline, with everything swappable removed. */
export function storyTokens(text) {
  let t = fold(String(text || ""));
  for (const [re, to] of ALIASES) t = t.replace(re, to);
  const out = new Set();
  for (let w of t.toLowerCase().split(/[^a-z0-9£$€.]+/)) {
    w = w.replace(/^[£$€]/, "").replace(/\.$/, "");
    if (!w) continue;
    if (ROMAN[w]) w = ROMAN[w];
    if (STORY_STOP.has(w) || SWAPPABLE.has(w)) continue;
    out.add(stem(w));
  }
  return out;
}

/** Every money figure in the text, normalised so £400m and £400M agree. */
export function moneyKey(text) {
  const out = new Set();
  const re = /[£$€]\s?(\d+(?:\.\d+)?)\s?(bn|billion|m|million|k|thousand)?/gi;
  let m;
  while ((m = re.exec(String(text || "")))) {
    const unit = /^b/i.test(m[2] || "") ? "bn" : /^m/i.test(m[2] || "") ? "m" : /^(k|t)/i.test(m[2] || "") ? "k" : "";
    out.add(`${m[1]}${unit}`);
  }
  return out;
}

/** The named parties: capitalised words and acronyms, which are the actors. */
export function entityTokens(text) {
  const t = fold(String(text || ""));
  const out = new Set();
  for (const m of t.matchAll(/\b[A-Z][a-z]{3,}\b|\b[A-Z]{3,}\b/g)) {
    const w = m[0].toLowerCase();
    if (!STORY_STOP.has(w) && !SWAPPABLE.has(w)) out.add(stem(w));
  }
  return out;
}

/**
 * Are these two headlines the same story?
 *
 * TWO RULES, AND THE SECOND ONE EARNS ITS PLACE. Token overlap at 0.55 catches
 * the rewrite ("acquires"/"buys", "Engineering Stage 5"/"Engineering Services
 * 5", a title cut off at a different width). It does NOT catch a pair written
 * from opposite ends — "Balfour bags £400m Scottish grid superhub deal" and
 * "SSEN picks Balfour Beatty for £400m substations" share two words out of
 * eleven. What they share is the FIGURE and a PARTY, and one contractor
 * winning two different £400m jobs inside three weeks is rarer than a trade
 * title and a wire reporting one award, so that pair is the second rule.
 *
 * WHAT IT DOES NOT DO, said plainly. "Semco, PTSC land Fengmiao 2 substation
 * job" and "Fengmiao II awards offshore substation contract" score 0.5: same
 * project, different parties named, no figure in either. Lowering the
 * threshold to reach it would start merging two genuine awards on one scheme,
 * which loses work rather than noise. And "MoD lines up £500m Portsmouth naval
 * jetty rebuild" is the same scheme as "Fountain Lake Jetty - Main Works
 * Contract" only if you know Fountain Lake is inside Portsmouth Naval Base.
 * That is knowledge, not similarity, and no threshold reaches it.
 */
/**
 * THE WORDS WHOSE WHOLE JOB IS TO TELL TWO PACKAGES APART.
 *
 * Measured over all 44,850 pairs in the audited 300, token overlap merged
 * three pairs it should not have, and every one was a family of near-identical
 * titles distinguished by a single word:
 *
 *   "Mechanical, Electrical and Public Health CONTRACTOR"
 *   "Mechanical, Electrical and Public Health CONSULTANT"
 *
 *   "LTC-Diversion Construction Works Agreement for Roads NORTH of the Thames"
 *   "Diversion Construction Works Agreement for KENT Roads"
 *
 *   "A66 Northern Trans Pennine Project (NTP) SCHEMES 1&2 - Skirsgill..."
 *   "A66 Northern Trans Pennine"
 *
 * That is not a flaw in the threshold, it is how this industry names lots. A
 * framework is let in packages whose titles differ by a role, a compass point
 * or a lot number, and merging two of them loses a live opportunity — the
 * first pair above is two Lower Thames Crossing agreements, both of which the
 * audit marked worth reading.
 *
 * So three classes of word BLOCK a merge outright when one headline has it and
 * the other does not: the role being bought, a compass point, and a lot or
 * phase number. Directions are read AFTER alias expansion on purpose, so that
 * "EGL4" and "Eastern Green Link 4" both count as eastern and stay one story.
 */
const DISCRIMINATOR = /^(contractors?|consultants?|consultancy|designers?|suppliers?|advisers?|advisors?|architects?|surveyors?|principal|north|northern|south|southern|east|eastern|west|western|midlands?|inner|outer|upper|lower)$/;
const PACKAGE_ID = /^(lots?|sublots?|schemes?|phases?|stages?|packages?|areas?|zones?|batch(?:es)?|tranches?|sectors?)\d*$/;

/** Words present in one headline and absent from the other that mean a different package. */
export function discriminators(text) {
  let t = fold(String(text || ""));
  for (const [re, to] of ALIASES) t = t.replace(re, to);
  const out = new Set();
  for (const w of t.toLowerCase().split(/[^a-z0-9]+/)) {
    if (!w) continue;
    if (DISCRIMINATOR.test(w) || PACKAGE_ID.test(w) || /^\d{1,3}$/.test(w)) out.add(w);
  }
  return out;
}

/** Do two headlines disagree on a role, a compass point or a lot number? */
export function differentPackage(a, b) {
  const da = discriminators(a);
  const db = discriminators(b);
  if (da.size !== db.size) return true;
  for (const x of da) if (!db.has(x)) return true;
  return false;
}

export function isNearDuplicate(a, b) {
  const ta = storyTokens(a);
  const tb = storyTokens(b);
  if (ta.size < 3 || tb.size < 3) return false;
  if (differentPackage(a, b)) return false;
  let shared = 0;
  for (const x of ta) if (tb.has(x)) shared += 1;
  const union = ta.size + tb.size - shared;
  if (shared >= 3 && union > 0 && shared / union >= 0.55) return true;

  const ma = moneyKey(a);
  const mb = moneyKey(b);
  if (!ma.size || !mb.size) return false;
  if (![...ma].some((x) => mb.has(x))) return false;
  const ea = entityTokens(a);
  const eb = entityTokens(b);
  return [...ea].some((x) => eb.has(x));
}

export function score(text) {
  const hit = [];
  let total = 0;
  // ESTABLISHING A QUALIFICATION SYSTEM IS NOT AN AWARD.
  //
  // Under the Utilities Contracts Regulations 2016 a utility may run a
  // qualification system: a standing list suppliers join. The notice opening
  // one says "appointed" and names suppliers, so the award trigger fired on
  // it at weight 3 — the heaviest in this file — and an award is supposed to
  // mean somebody has won work and will need a compound. Joining a list is
  // not winning work: no scheme, no site, no date, and nothing to mobilise.
  //
  // A call-off let THROUGH the system is still an award, which
  // isQualificationSystem() checks before it vetoes anything.
  const listOnly = isQualificationSystem(text);
  for (const t of TRIGGERS) {
    if (listOnly && t.id === "award") continue;
    if (t.patterns.some((p) => p.test(text))) { hit.push(t.id); total += t.weight; }
  }
  const sectors = classify(text);

  // A SECTOR IS NOT A MOMENT, AND ON ITS OWN IT MUST COUNT FOR NOTHING.
  // Adding the sector weight unconditionally gave "a nice photograph of a
  // turbine" a score of three — the renewables sector, no event, straight
  // into the queue. The sector answers "is this ours"; only a trigger
  // answers "has something happened", and the second question comes first.
  if (!hit.length) return { triggers: hit, sectors, score: 0 };

  // Given that something happened, the sector lifts it above its neighbours.
  // A substation award and a retail park award are both awards; only one of
  // them is work we could do, and the ranking has to say so.
  if (sectors.length) total += SECTOR_WEIGHT;
  else if (OFF_SECTOR.some((p) => p.test(text))) total -= OFF_SECTOR_PENALTY;
  return { triggers: hit, sectors, score: Math.max(0, total) };
}

/**
 * A NOTICE OUT OF A PROCUREMENT API, WHICH IS JSON AND NOT A FEED.
 *
 * WHY THIS HAD TO EXIST. extract() read RSS, Atom and, failing those, links
 * out of an HTML page. The procurement portals publish neither: Find a Tender
 * and Contracts Finder publish OCDS release packages, TenderNed publishes its
 * own JSON. Pointing the old extractor at one of those got a body that parsed
 * to nothing and a source that looked broken, so the single most valuable
 * class of source in this whole file was unreadable by construction.
 *
 * OCDS is a published standard, so the shape is known rather than guessed:
 * releases[] with tender.title, buyer.name, tenderPeriod.endDate and, once
 * let, awards[].suppliers[].name and awards[].value. That last pair is the
 * answer to "who won it and for how much" straight from the record, with no
 * trade journalist in between and no name to infer.
 *
 * Deliberately tolerant about the envelope. Every portal wraps the same
 * releases in a differently named key, and a watcher should not fail on the
 * name of a container.
 */
const strip = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;|&#\d+;/gi, " ").replace(/\s+/g, " ").trim();

const JSON_ENVELOPES = ["releases", "results", "items", "data", "notices", "publicaties", "records", "embedded"];

const money = (v) => {
  if (!v || typeof v !== "object") return "";
  const n = Number(v.amount);
  if (!Number.isFinite(n)) return "";
  const cur = v.currency === "GBP" ? "£" : v.currency === "EUR" ? "€" : `${v.currency || ""} `;
  // Written the way the trade press writes it, so the value trigger — which
  // matches "£4.17m" and not "4170000" — sees it.
  if (n >= 1e9) return `${cur}${(n / 1e9).toFixed(2).replace(/\.00$/, "")}bn`;
  if (n >= 1e6) return `${cur}${(n / 1e6).toFixed(2).replace(/\.00$/, "")}m`;
  return `${cur}${n.toLocaleString("en-GB")}`;
};

/**
 * THE LINK HAS TO GO TO THE NOTICE, AND ON THE SECOND LIVE RUN IT DID NOT.
 *
 * Every one of thirteen Find a Tender signals linked to
 * .../api/1.0/ocdsReleasePackages?updatedFrom=... — the API endpoint the sweep
 * had just read. Clicking one gave a reader a megabyte of JSON. The items
 * deduplicated correctly, because the fingerprint uses the title too, so this
 * was never going to show up as a bug in the data; it was only ever going to
 * show up as a person giving up on the queue.
 *
 * OCDS does not mandate a human URL, so three things are tried in order: a URL
 * the record states, a template the source provides for building one from the
 * record's own identifier, and failing both, the source's human-facing search
 * page — never the API address. The identifier goes into the summary either
 * way, so the notice is findable by hand when no link can be built.
 */
/**
 * THE CONTACT ON THE NOTICE, AND WHOSE IT ACTUALLY IS.
 *
 * WHY THIS IS SAFE WHERE A CRAWLER WOULD NOT BE. The whole reason this is a
 * watcher and not a harvester is that it does not go looking for people's
 * addresses. This does not either: OCDS has a contactPoint field, the
 * publisher filled it in for exactly this purpose, and it arrives in the same
 * response as the award. Nothing is crawled and nothing is guessed.
 *
 * The rule does not relax, though. A notice contact is very often a named
 * buyer — firstname.lastname@ — and that is personal data whatever field it
 * came in. So nothing here decides what may be kept: the address is handed on
 * raw and contact.js scrubs it on the way into storage, exactly as it does an
 * address found on a page. One gate, not two.
 *
 * AND WHOSE ADDRESS IT IS MATTERS AS MUCH AS WHAT IT IS. On an award notice
 * the contactPoint belongs to the BUYER who let the contract, while the party
 * that needs a compound is the SUPPLIER who won it. An address shown without
 * that label invites somebody to write to National Grid asking to supply OCU,
 * which is one email and all the credibility.
 */
const contactFrom = (r, tender) => {
  const parties = Array.isArray(r.parties) ? r.parties : [];
  const roleOf = (p) => (Array.isArray(p.roles) ? p.roles.map((x) => String(x).toLowerCase()) : []);

  // Suppliers first where one is listed with a contact: on an award that is
  // the party worth writing to. Then the buyer, then anyone else named.
  const ranked = [
    ...parties.filter((p) => roleOf(p).includes("supplier")),
    ...parties.filter((p) => roleOf(p).some((x) => x === "buyer" || x === "procuringentity")),
    ...parties.filter((p) => !roleOf(p).length),
  ];
  const candidates = [
    ...ranked.map((p) => ({ cp: p.contactPoint || {}, org: strip(p.name), role: roleOf(p)[0] || null })),
    { cp: tender.contactPoint || {}, org: strip((r.buyer && r.buyer.name) || ""), role: "buyer" },
    { cp: r.contactPoint || {}, org: strip((r.buyer && r.buyer.name) || ""), role: "buyer" },
  ];

  /**
   * PREFER A ROLE ADDRESS OVER A BETTER-RANKED PERSONAL ONE.
   *
   * Taking simply the first address in rank order threw away a usable one: a
   * supplier listed with a named buyer would mask the client's procurement@
   * further down, and the card would end up showing nothing when there was
   * something perfectly fair to show.
   *
   * isRoleAddress is used here to CHOOSE, not to decide what may be kept.
   * scrub() still does that on the way into storage, so there is one gate and
   * this is only a preference ahead of it. If every address on the notice is
   * personal, the best-ranked one is still handed on — and scrub will null it,
   * leaving contactFound to say that a contact exists on the notice without
   * storing who.
   */
  let role = null, any = null, url = null;
  for (const c of candidates) {
    if (!url && typeof c.cp.url === "string" && c.cp.url.trim()) url = c.cp.url.trim();
    const email = typeof c.cp.email === "string" ? c.cp.email.trim() : "";
    if (!email) continue;
    const entry = { address: email, org: c.org, role: c.role };
    if (!any) any = entry;
    if (!role && isRoleAddress(email)) role = entry;
  }
  const found = role || any;
  return {
    // Raw, on purpose. scrub() is the only thing that decides.
    roleAddress: found ? found.address : null,
    contactOrg: found ? found.org || null : null,
    contactRole: found ? found.role || null : null,
    contactFound: Boolean(found),
    contactUrl: url,
  };
};

const clean = (v) => (v === undefined || v === null || !String(v).trim() ? null : String(v).trim());

const noticeId = (r, tender) => {
  for (const c of [r.ocid, r.id, tender.id, r.noticeId, r.publicatieId, r.releaseId]) {
    const v = clean(c);
    if (v) return v;
  }
  return null;
};

/**
 * A TEMPLATE RESOLVES THE FIELD IT NAMES, AND REFUSES IF THAT FIELD IS ABSENT.
 *
 * THE TRAP THIS AVOIDS. The first version replaced {id}, {ocid} and {ref} with
 * whatever identifier happened to be available, treating them as synonyms. On
 * Find a Tender they very nearly are. On Contracts Finder they are NOT: the
 * notice page is keyed by a GUID which is a different value from the ocid, so
 * a template written as /Notice/{id} and filled with an ocid would have given
 * every single Contracts Finder signal a confident dead link — worse than the
 * search-page fallback it replaced, because a reader would stop trusting the
 * links rather than the one link.
 *
 * So {ocid} means the ocid and nothing else, {id} means the record id, and a
 * template naming a field the record does not carry builds no URL at all.
 */
function fromTemplate(template, r, tender) {
  const values = {
    ocid: clean(r.ocid),
    id: clean(r.id) || clean(tender.id) || clean(r.noticeId),
    ref: noticeId(r, tender),
  };
  let missing = false;
  const url = String(template).replace(/\{(ocid|id|ref)\}/g, (_, key) => {
    if (!values[key]) { missing = true; return ""; }
    return encodeURIComponent(values[key]);
  });
  return missing ? null : url;
}

/**
 * THE NOTICE FIRST, THE PROCUREMENT PAGE ONLY IF THERE IS NO NOTICE.
 *
 * A correction, and the distinction matters more than it looks. In a Find a
 * Tender release the `id` is THE NOTICE NUMBER — 065943-2025 — and the ocid
 * identifies the WHOLE PROCUREMENT, which can carry many notices across
 * planning, tender, award and contract. Linking to /procurement/<ocid> landed
 * a reader on the process and left them to find which of its notices the
 * signal was actually about. That is a step removed from the opportunity, and
 * "a step removed" is the entire complaint this was meant to answer.
 *
 * So a source may give an ordered list of templates. The first whose fields
 * the record actually carries wins; the rest are fallbacks. The ocid is also
 * the less stable of the two — Find a Tender states that a procurement's ocid
 * can be replaced — which is a second reason to prefer the notice number.
 */
function bestTemplate(templates, r, tender) {
  for (const t of [].concat(templates || [])) {
    const url = fromTemplate(t, r, tender);
    if (url) return url;
  }
  return null;
}

/**
 * THE NEXT PAGE, AND WHY NOT HAVING IT MADE THE BEST SOURCES USELESS.
 *
 * The notice APIs are windowed queries read one response at a time, and the
 * window was seven days. That is right for news and wrong for the thing worth
 * most: a DYNAMIC MARKET is open-ended, admits members at any time and may
 * have been published in February. National Grid's substation market was
 * eight months old and still open — and a seven-day window could never return
 * it, however good the patterns got.
 *
 * Widening the window is not enough on its own, because a response holds a
 * hundred notices and says where the rest are. So a source may declare how
 * many pages to follow, and the sweep follows them through the same polite
 * fetcher: one host at a time, five seconds apart, robots.txt obeyed.
 */
export function nextLink(body, baseUrl) {
  let doc;
  try { doc = JSON.parse(body); } catch { return null; }
  for (const cand of [doc && doc.links && doc.links.next, doc && doc.next, doc && doc.nextPage,
                      doc && doc._links && doc._links.next && doc._links.next.href]) {
    if (typeof cand === "string" && cand.trim()) {
      try { return new URL(cand, baseUrl).toString(); } catch { return null; }
    }
  }
  return null;
}

export function extractJson(body, baseUrl, { noticeUrl = null, siteUrl = null } = {}) {
  let doc;
  try { doc = JSON.parse(body); } catch { return null; }
  let rows = Array.isArray(doc) ? doc : null;
  if (!rows) {
    for (const key of JSON_ENVELOPES) {
      const v = doc && doc[key];
      if (Array.isArray(v)) { rows = v; break; }
      // One level of nesting, which is where HAL-style APIs keep theirs.
      if (v && typeof v === "object") {
        for (const inner of JSON_ENVELOPES) if (Array.isArray(v[inner])) { rows = v[inner]; break; }
      }
      if (rows) break;
    }
  }
  if (!Array.isArray(rows)) return null;

  const items = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const tender = r.tender || r.Tender || {};
    const title = strip(tender.title || r.title || r.name || r.publicatieNaam || r.opdrachtNaam || r.noticeTitle || "");
    if (!title) continue;

    const parts = [];
    const buyer = strip((r.buyer && r.buyer.name) || r.buyerName || r.aanbestedendeDienstNaam || (r.parties && r.parties[0] && r.parties[0].name) || "");
    if (buyer) parts.push(`Buyer: ${buyer}.`);
    const desc = strip(tender.description || r.description || r.omschrijving || "");
    if (desc) parts.push(desc.slice(0, 600));

    // The winner and the price, from the record itself.
    for (const a of (Array.isArray(r.awards) ? r.awards : [])) {
      const who = (Array.isArray(a.suppliers) ? a.suppliers : []).map((x) => strip(x && x.name)).filter(Boolean);
      const sum = money(a.value);
      if (who.length) parts.push(`Contract awarded to ${who.join(", ")}${sum ? ` — ${sum}` : ""}.`);
      else if (sum) parts.push(`Contract value ${sum}.`);
      if (a.contractPeriod && (a.contractPeriod.startDate || a.contractPeriod.endDate)) {
        parts.push(`Period ${strip(a.contractPeriod.startDate || "")} to ${strip(a.contractPeriod.endDate || "")}.`);
      }
    }
    const tv = money(tender.value || tender.minValue || r.value);
    if (tv && !parts.some((x) => x.includes(tv))) parts.push(`Estimated value ${tv}.`);

    // The closing date, said in words so extractDeadline reads it the same
    // way it reads a date out of a press release. One path, not two.
    const period = tender.tenderPeriod || tender.participationPeriod || {};
    const ends = period.endDate || r.sluitingsdatum || r.deadline || "";
    if (ends) parts.push(`Closing date ${String(ends).slice(0, 10)}.`);

    const ref = noticeId(r, tender);
    if (ref) parts.push(`Reference ${ref}.`);

    let url = "";
    for (const cand of [r.url, r.uri, r.noticeUrl, r.links && r.links.self, r.publicatieUrl,
                        (Array.isArray(tender.documents) && tender.documents[0] && tender.documents[0].url)]) {
      if (typeof cand === "string" && cand) { url = cand; break; }
    }
    // A template the source gives us, filled from the record's identifier.
    if (!url && noticeUrl) url = bestTemplate(noticeUrl, r, tender) || "";
    // Last resort: the human search page, never the API endpoint we just read.
    if (!url) url = siteUrl || "";
    try { url = new URL(url || baseUrl, baseUrl).toString(); } catch { url = siteUrl || baseUrl; }

    /**
     * THE NAMES COME OFF THE RECORD, NOT OUT OF A REGEX.
     *
     * This is the whole advantage of reading the notice rather than an
     * article about it: OCDS states who the buyer is and who the suppliers
     * are in named fields. Guessing them from a Title Case notice heading
     * produced "AGR Unique Ref" and "Cough Assist Therapy Devices" on the
     * live run. There is no reason to guess when the record says.
     */
    const orgs = [];
    const add = (n) => { const v = strip(n); if (v && v.length > 2 && !orgs.includes(v)) orgs.push(v); };
    for (const a of (Array.isArray(r.awards) ? r.awards : [])) {
      for (const sup of (Array.isArray(a.suppliers) ? a.suppliers : [])) add(sup && sup.name);
    }
    add(buyer);   // the supplier first: on an award it is the one who needs a compound

    const contact = contactFrom(r, tender);

    /**
     * WHO LET IT AND WHO WON IT, AS SEPARATE FIELDS.
     *
     * Both were already in the summary as prose, which is readable and
     * useless: a person had to parse a sentence to answer the only question
     * that decides whether a signal is worth an hour — who do I write to. On
     * an award the supplier needs the compound and the buyer let the work,
     * and the card has to be able to label them differently.
     */
    const suppliers = [];
    for (const a of (Array.isArray(r.awards) ? r.awards : [])) {
      for (const sup of (Array.isArray(a.suppliers) ? a.suppliers : [])) {
        const n = strip(sup && sup.name);
        if (n && !suppliers.includes(n)) suppliers.push(n);
      }
    }

    items.push({
      title, url, orgs: orgs.slice(0, 6),
      buyer: buyer || null,
      suppliers: suppliers.slice(0, 6),
      ...contact,
      summary: parts.join(" "),
      publishedAt: Date.parse(r.date || r.publishedDate || r.publicatieDatum || tender.datePublished || "") || null,
    });
  }
  return items.length ? items : null;
}

/**
 * Items out of a feed or a listing page.
 *
 * RSS and Atom first because they are structured and stable; an HTML listing
 * is a fallback and is read conservatively — a link with enough text beside
 * it to judge, and nothing inferred that is not on the page.
 */
export function extract(body, baseUrl, opts = {}) {
  // JSON first: a procurement API's body would otherwise fall through to the
  // HTML branch and parse to nothing, which reads on screen as a dead source.
  const asJson = extractJson(body, baseUrl, opts);
  if (asJson) return asJson;

  const items = [];
  const rss = [...String(body).matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map((m) => m[0]);
  for (const block of rss) {
    const title = strip((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(block) || [])[1]);
    let link = strip((/<link[^>]*>([\s\S]*?)<\/link>/i.exec(block) || [])[1])
            || (/<link[^>]*href=["']([^"']+)["']/i.exec(block) || [])[1] || "";
    const summary = strip((/<(description|summary|content[^>]*)>([\s\S]*?)<\/(description|summary|content)>/i.exec(block) || [])[2]);
    const date = strip((/<(pubDate|published|updated)>([\s\S]*?)<\/\1>/i.exec(block) || [])[2]);
    if (!title) continue;
    try { link = new URL(link, baseUrl).toString(); } catch { link = baseUrl; }
    items.push({ title, url: link, summary, publishedAt: Date.parse(date) || null });
  }
  if (items.length) return items;

  for (const m of String(body).matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{8,300}?)<\/a>/gi)) {
    const title = strip(m[2]);
    if (title.length < 20) continue;             // navigation, not a story
    let link;
    try { link = new URL(m[1], baseUrl).toString(); } catch { continue; }
    items.push({ title, url: link, summary: "", publishedAt: null });
  }
  return items.slice(0, 200);
}
