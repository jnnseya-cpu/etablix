/**
 * The three things this business must never claim, checked in what it writes.
 *
 * ETABLIX's position rests on three refusals. Each is recorded — in
 * `DELIVERY_INVARIANTS`, in the agent briefs, on the public pages — and until
 * now each was recorded only as an instruction. An instruction is a thing a
 * model is asked to follow. A check is a thing that happens.
 *
 * The difference matters more here than anywhere else in the system, because
 * all three failures read perfectly well. There is nothing obviously wrong
 * with a sentence saying ETABLIX will manage the construction phase, or that
 * we will install the compound, or that we will contract the suppliers. They
 * are ordinary, confident, competent-sounding construction English. They are
 * also, in order: an unlawful assumption of a statutory role, a claim to a
 * capability the company does not have, and an offer the insurance does not
 * answer.
 *
 * WHAT EACH REFUSAL IS FOR.
 *
 * 1 · CDM PRINCIPAL CONTRACTOR AND PRINCIPAL DESIGNER. Under CDM 2015 these
 *     are appointed roles, held by one organisation at a time, carrying
 *     statutory duties. Most of the firms this business sells to hold them
 *     themselves, on their own sites. A supplier whose document implies it
 *     is taking one is telling the buyer either that it misunderstands the
 *     regime or that it intends to compete with them. Both end the
 *     conversation, and the second ends it permanently.
 *
 * 2 · SELF-DELIVERY. The company holds no plant, no direct labour and no
 *     works contracts. It specifies, procures and integrates; specialist
 *     subcontractors supply and install. A document claiming otherwise is a
 *     claim that fails the first competent question, and on a prequalification
 *     it is a false declaration.
 *
 * 3 · HOLDING THE SUPPLY CHAIN. Under Advisory and Management Integrator the
 *     client holds every supplier contract and pays every supplier. That is
 *     the USP — "you hold every supplier contract; we never hold your money"
 *     — and a deliverable written under either model that says ETABLIX will
 *     contract or pay the suppliers offers the opposite of what was sold.
 *
 *     Under Model C, Prime Service Contractor, the position reverses: ETABLIX
 *     holds every supplier contract and pays every supplier, with delivery
 *     commencing 4 January 2027. That is why the allowance is a NAMED SET,
 *     MODEL_C_RULES below, and not a flag that switches the guard off: the
 *     model changes who holds the contracts and changes nothing else.
 *
 * HOW IT READS, AND WHY THAT IS HARD. The same words appear legitimately all
 * the time. "The Principal Contractor shall..." is correct in an Employer's
 * Requirements clause addressed to somebody else. "We do not take the
 * Principal Contractor appointment" is the sentence the business wants to
 * see. So this matches a CLAIM — a first-person subject joined to a
 * prohibited predicate — and ignores the same predicate anywhere else. The
 * cost of that choice is that an unusual phrasing slips through; the cost of
 * the other choice is a guard that fires on every correct document and is
 * therefore turned off within a week.
 *
 * It reports rather than blocks, and the independent challenger is where a
 * bid is stopped. A guard that blocks on a regular-expression match would be
 * overruled the first time it was wrong, and overruled permanently.
 */

/** The subject of a claim: this company, speaking about itself. */
const SUBJECT = "(?:etablix|we|our team|the company|jnn global(?: ltd)?)";

/** Hedges that turn a claim into its opposite, and must not be flagged. */
const NEGATED = /\b(?:not|never|no|nor|neither|without|cannot|can't|does not|do not|don't|won't|will not|excludes?|excluding|other than|rather than)\b/i;

/**
 * Each rule is a predicate the subject must not be joined to. `window` is how
 * far after the subject the predicate may sit and still be the same claim;
 * beyond it, the two are probably in different sentences.
 */
const RULES = [
  {
    id: "cdm",
    label: "CDM Principal Contractor or Principal Designer",
    predicate: /\b(?:act(?:ing|s)? as|appointed as|take[sn]?|taking|accept(?:s|ing)?|assume[sd]?|will be|shall be|are|is)\b[^.;]{0,60}\b(?:the\s+)?principal\s+(?:contractor|designer)\b/i,
    why: "Under CDM 2015 these are appointed statutory roles. Most buyers hold them themselves, and a supplier implying it is taking one is competing with its own customer.",
  },
  {
    id: "cdm-duty",
    label: "a CDM Principal Contractor duty, held in our name",
    predicate: /\b(?:will|shall|we)\b[^.;]{0,40}\b(?:prepare|produce|own|hold|discharge)\b[^.;]{0,30}\bconstruction phase plan\b/i,
    why: "The construction phase plan is the Principal Contractor's duty. Writing it into our scope is the appointment by another name.",
  },
  {
    id: "self-delivery",
    label: "self-delivery with our own labour or plant",
    predicate: /\b(?:will|shall|we)\b[^.;]{0,40}\b(?:self-?deliver|install|erect|construct|build|excavate|lay|commission)\b(?![^.;]{0,30}\bspecif)/i,
    why: "The company holds no plant, no direct labour and no works contracts. It specifies, procures and integrates; the suppliers install.",
  },
  {
    id: "own-plant",
    // STANDALONE, because the possessive IS the subject. "Our own plant will
    // be mobilised in week three" never names the company and is the claim
    // all the same — and it is the phrasing somebody reaches for precisely
    // when they are describing a capability that is not there.
    standalone: true,
    label: "plant or labour held by us",
    // "OF OUR OWN" IS THE SAME CLAIM INVERTED. "Plant and labour of our own
    // will be mobilised" contains no "our plant" at all, and the passive
    // normaliser cannot reach it because no agent is named: nobody is said
    // to be doing it.
    predicate: /\bour\s+(?:own\s+)?(?:plant|labour|workforce|operatives|fleet|depot|yard)\b|\b(?:plant|labour|workforce|operatives|fleet|depot|yard)\b[^.;]{0,30}\bof our own\b/i,
    why: "There is none. A claim of owned resource fails the first competent question and, on a prequalification, is a false declaration.",
  },
  {
    id: "holds-contracts",
    label: "ETABLIX holding the supplier contracts",
    // BOTH WORD ORDERS. This matched only "we will appoint the subcontractors"
    // and missed "every subcontractor we appoint", which is the same claim with
    // the clause reversed and is how a person actually writes it in a policy
    // line. A draft saying "one policy for every subcontractor we appoint"
    // passed this guard clean on 2 December 2026.
    predicate: /\b(?:will|shall|we)\b[^.;]{0,40}\b(?:contract|engage|appoint|employ)\b[^.;]{0,25}\b(?:the\s+)?(?:suppliers?|subcontractors?|supply chain)\b|\b(?:suppliers?|subcontractors?|supply chain)\b[^.;]{0,20}\b(?:we|ETABLIX)\s+(?:contract|engage|appoint|employ)s?\b/i,
    why: "Under Advisory and Management Integrator the client holds every supplier contract and this is the opposite of what was sold. Only a Model C deliverable may say ETABLIX contracts the suppliers, and only for the site-services system.",
  },
  // THE OPERATIONAL FORMS, WHICH THE TWO RULES AROUND THEM MISSED.
  //
  // holds-contracts and holds-money were written against the sentences
  // somebody puts in a PROPOSAL — "we will contract the suppliers", "we will
  // pay the supply chain". Both fire on those. Neither fired on the sentences
  // the platform actually SENDS:
  //
  //   "ETABLIX purchase order 1234 — this order and those terms form your
  //    contract"
  //   "This is our payment notice. The sum we intend to pay…"
  //   "ETABLIX remittance — paid to your verified account"
  //
  // Those went out of catalog.js to real suppliers and passed this guard
  // clean, because a purchase order is a noun and a remittance is a noun, and
  // the rules were looking for a verb with "the suppliers" after it. An order
  // in our name IS the supplier contract, and a payment notice in our name IS
  // the statutory act of a paying party — stronger evidence of the position
  // than any paragraph in a proposal.
  //
  // All three exclude a sentence naming the CLIENT as the actor, because "the
  // client's purchase order" and "the client certifies and pays" are the
  // correct forms and have to stay sayable.
  {
    id: "issues-order",
    // STANDALONE for the same reason own-plant is: the possessive IS the
    // subject. "Our payment notice" never names the company and is the claim
    // all the same, and checkPosition skips a non-standalone rule on any
    // sentence without the subject in it — which is why these three fired on
    // a test string and not on the template that shipped.
    standalone: true,
    label: "a purchase order or framework terms in our own name",
    // POSSESSION, OR THE ACT OF IT. This names a NOUN held in our name, so
    // the active-voice rendering — "ETABLIX will issue the purchase order" —
    // does not match it however well it reads. Issuing one is holding one,
    // so the act counts too, and so does "in our name".
    predicate: /(?![^.;]*\bclient\b)(?:\b(?:ETABLIX|our)\s+(?:purchase\s+order|framework\s+terms)\b|\b(?:ETABLIX|we|our\s+\w+)\b[^.;]{0,25}\b(?:issue|issues|issued|place|places|placed|raise|raises|raised)\b[^.;]{0,25}\b(?:purchase\s+order|framework\s+terms)\b|\b(?:purchase\s+order|framework\s+terms)\b[^.;]{0,25}\bin our name\b)/i,
    why: "The client places the order and holds the terms. An order in our name is the supplier contract held by us, and the policy insuring a consultant does not answer it.",
  },
  {
    id: "issues-payment-notice",
    // STANDALONE for the same reason own-plant is: the possessive IS the
    // subject. "Our payment notice" never names the company and is the claim
    // all the same, and checkPosition skips a non-standalone rule on any
    // sentence without the subject in it — which is why these three fired on
    // a test string and not on the template that shipped.
    standalone: true,
    label: "a payment notice, pay less notice or remittance in our own name",
    // Same shape. Giving a payment notice under s.110A is the statutory act
    // of the paying party, so doing it is being one.
    predicate: /(?![^.;]*\bclient\b)(?:\b(?:ETABLIX|our)\s+(?:payment\s+notice|pay\s?less\s+notice|remittance|payment\s+certificate)\b|\b(?:ETABLIX|we|our\s+\w+)\b[^.;]{0,25}\b(?:issue|issues|issued|give|gives|given|serve|serves|served)\b[^.;]{0,25}\b(?:payment\s+notice|pay\s?less\s+notice|remittance|payment\s+certificate)\b|\b(?:payment\s+notice|pay\s?less\s+notice|remittance)\b[^.;]{0,25}\bin our name\b)/i,
    why: "The payment notice under s.110A of the Housing Grants, Construction and Regeneration Act 1996 is the paying party's statutory act. Issuing one in our name makes us the payer. We assess; the client certifies.",
  },
  {
    id: "pays-the-supplier",
    // STANDALONE for the same reason own-plant is: the possessive IS the
    // subject. "Our payment notice" never names the company and is the claim
    // all the same, and checkPosition skips a non-standalone rule on any
    // sentence without the subject in it — which is why these three fired on
    // a test string and not on the template that shipped.
    standalone: true,
    label: "a first-person commitment to pay the supplier",
    predicate: /(?![^.;]*\bclient\b)\b(?:we|ETABLIX)\b[^.;]{0,24}\b(?:intend to pay|will pay|shall pay|make payment|remit)\b/i,
    why: "\u201cYou hold every supplier contract; we never hold your money.\u201d A sum we commit to paying is money we are holding.",
  },
  // NOTHING COVERED SITE CONTROL, and it is the claim a safety policy reaches
  // for first. "Our sites", "all ETABLIX sites", "one policy across our
  // sites" — each asserts that this company is the one in control of a
  // construction site, which is the Principal Contractor's position under
  // CDM 2015 and the thing the company's own health and safety policy
  // expressly disclaims: it says "comply with the rules of every site WE
  // ENTER, and with the instructions of the contractor in control of it".
  //
  // So this fires on possession and on control, and NOT on presence. "Every
  // site we enter", "any site or premises", "on a client's site" are the
  // correct forms and have to stay sayable, or the policy that gets this
  // right would fail the guard that is supposed to protect it.
  {
    id: "controls-the-site",
    standalone: true,
    label: "a construction site held as ours to control",
    // And the act: running a site is controlling it. The exclusion for
    // "enter", "client", "contractor in control" and "visit" governs the
    // whole predicate, so the correct forms stay sayable.
    predicate: /(?![^.;]*\b(?:enter|client'?s?|contractor in control|visit)\b)(?:\b(?:our|ETABLIX)\s+(?:sites?|compounds?|projects?\s+sites?)\b|\b(?:sites?|compounds?)\s+(?:we|ETABLIX)\s+(?:run|operate|control|manage)s?\b|\b(?:ETABLIX|we)\b[^.;]{0,20}\b(?:run|runs|operate|operates|control|controls|manage|manages)\b[^.;]{0,20}\b(?:the\s+)?(?:sites?|compounds?)\b)/i,
    why: "ETABLIX does not control a construction site. A contractor is in control of every site it enters, and the company's own policy says so. Claiming the site claims the Principal Contractor's position with it.",
  },
  {
    id: "holds-money",
    label: "ETABLIX paying the supply chain",
    predicate: /\b(?:will|shall|we)\b[^.;]{0,40}\b(?:pay|settle|fund|remunerate)\b[^.;]{0,25}\b(?:the\s+)?(?:suppliers?|subcontractors?|supply chain)\b/i,
    why: "“You hold every supplier contract; we never hold your money” is the sentence that separates this business from an intermediary.",
  },
];

/** Sentences, roughly — enough to judge whether a subject and a predicate belong together. */
function sentences(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .split(/(?<=[.!?:;])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Scan a deliverable for claims the business must not make.
 *
 * `allow` lists rule ids to skip, for the one legitimate case: a document
 * that exists to describe Model C internally, where "ETABLIX contracts every
 * supplier" is the accurate description of a model that is designed and not
 * offered.
 */
/**
 * THE PASSIVE VOICE, WHICH EVERY RULE IN THIS FILE WAS BLIND TO.
 *
 * Probed on 11 December 2026: all TEN rules fire on "we will appoint the
 * subcontractors" and none fires on "the subcontractors are engaged by us".
 * Not ten bugs — one. Every predicate is written subject-verb-object, and a
 * construction document is written in the passive almost by convention: "the
 * works shall be carried out by", "the compound will be established by", "the
 * payment notice is issued by". That is the register of a method statement, a
 * scope of works and a contract, which is to say the register of nearly
 * everything this guard is meant to read.
 *
 * It had been patched three times as three separate word-order misses —
 * holds-contracts on 2 December, the brand-naming scan before it, and
 * isQualificationSystem on 11 December — before anybody probed the whole set
 * and found the cause.
 *
 * SO THE TEXT IS NORMALISED, NOT THE TEN PATTERNS. "<something> is VERBed by
 * us" yields an extra active-voice rendering, appended for matching only, and
 * every rule sees it without being touched. Rule eleven inherits it too, which
 * a tenth patch would not have given.
 *
 * WHAT IT IS AND IS NOT. It is a matching aid, never shown to anyone, so it is
 * allowed to be ungrammatical: it emits both stem candidates because strip-the
 * -d and strip-the-ed both occur, and a handful of irregular participles are
 * listed by name because "paid" does not become "pay" by any rule.
 *
 * THE AGENT MUST BE US. "The purchase order is issued by the client" is the
 * correct sentence and must stay sayable, so only an agent naming this company
 * produces a rendering at all.
 */
const IRREGULAR = {
  paid: "pay", made: "make", taken: "take", given: "give", held: "hold",
  built: "build", sent: "send", let: "let", run: "run", drawn: "draw",
  undertaken: "undertake", borne: "bear", kept: "keep", met: "meet",
  laid: "lay", won: "win", lost: "lose", put: "put", set: "set",
};

/**
 * Stem candidates for a past participle, both of them, because strip-the-d and
 * strip-the-ed both occur.
 *
 * ANY WORD IS ACCEPTED in that slot rather than one ending -ed, -n or -t: the
 * first version required those and silently skipped "paid", which is the verb
 * in the sentence this whole guard exists to catch. The looseness is safe
 * because a rendering is only produced when the AGENT names this company, so
 * the worst case is an ungrammatical string nobody sees that matches nothing.
 */
function stems(participle) {
  const w = participle.toLowerCase();
  if (IRREGULAR[w]) return [IRREGULAR[w]];
  if (w.endsWith("ied")) return [w.slice(0, -3) + "y"];
  if (w.endsWith("ed")) return [w.slice(0, -2), w.slice(0, -1)];   // appoint / engage
  if (w.endsWith("n")) return [w.slice(0, -1), w];
  return [w];
}

/**
 * An extra active-voice rendering of any passive clause whose agent is this
 * company. Appended to the text the rules are tested against; the original is
 * never altered and the rendering is never displayed.
 */
export function activeVoice(text) {
  const t = String(text || "");
  if (!t) return "";
  const PASSIVE = /\b([^.;]{1,70}?)\s+(?:is|are|was|were|will be|shall be|would be|can be|may be|being|been|to be)\s+([a-z]{2,})\b\s+(?:by|in)\s+((?:ETABLIX|us|our\s+\w+|the company)\b)/gi;
  const out = [];
  for (const m of t.matchAll(PASSIVE)) {
    const [, object, participle, agent] = m;
    const who = /our\s/i.test(agent) ? agent : (/etablix/i.test(agent) ? "ETABLIX" : "we");
    for (const stem of stems(participle)) out.push(`${who} will ${stem} ${object.trim()}`);
  }
  return out.join(". ");
}

export function checkPosition(text, { allow = [] } = {}) {
  const skip = new Set(allow);
  const findings = [];
  const subjectRe = new RegExp(`\\b${SUBJECT}\\b`, "i");

  // EVERY RULE SEES THE ACTIVE-VOICE RENDERING TOO, so none of them had to be
  // rewritten and rule eleven inherits it. The original text is unchanged;
  // this only adds sentences for the predicates to read.
  const rendered = activeVoice(text);
  const toRead = rendered ? `${text}. ${rendered}` : text;

  for (const s of sentences(toRead)) {
    // A sentence that denies the thing is the sentence we want to see.
    if (NEGATED.test(s)) continue;
    const hasSubject = subjectRe.test(s);
    for (const rule of RULES) {
      if (skip.has(rule.id)) continue;
      if (!rule.standalone && !hasSubject) continue;
      if (!rule.predicate.test(s)) continue;
      findings.push({ rule: rule.id, label: rule.label, why: rule.why, sentence: s.slice(0, 180) });
    }
  }

  // One finding per rule is enough to act on; the rest are the same problem.
  const byRule = new Map();
  for (const f of findings) if (!byRule.has(f.rule)) byRule.set(f.rule, f);

  const unique = [...byRule.values()];
  return {
    findings: unique,
    occurrences: findings.length,
    ok: unique.length === 0,
    say: unique.length === 0
      ? "nothing in this document claims a CDM appointment, self-delivery, or that ETABLIX holds the supplier contracts"
      : `${unique.length} position breach(es): ${unique.map((f) => f.label).join("; ")}`,
  };
}

/** The notes an approver reads. */
export function positionNotes(result) {
  if (!result || result.ok) return [];
  return result.findings.map(
    (f) => `POSITION — this document claims ${f.label}. ${f.why} The sentence: “${f.sentence}”`,
  );
}

/** One sentence for the run log. */
export function positionStatement(result) {
  if (!result) return "the position guard did not run";
  return result.say;
}

/**
 * THE MODEL C ALLOWANCE, AS ONE NAMED THING.
 *
 * Model C — Prime Service Contractor — is the one delivery model under which
 * ETABLIX does hold the supplier contracts and does pay the supply chain, and
 * it may be described INTERNALLY while the policy insuring a consultant makes
 * it unofferable to a client. checkPosition takes `{ allow: [...] }` for that.
 *
 * It is exported as a set because a caller that retypes the list gets it
 * wrong the moment a rule is added — which happened the first time: the only
 * caller named holds-contracts and holds-money, and the three operational
 * rules above then blocked a sentence the allowance was supposed to permit.
 * A list written out by hand in each caller is the failure this whole file is
 * an argument against.
 *
 * CDM and self-delivery are NOT in it. Model C is prime for the site-services
 * system only: it never carries a Principal Contractor appointment and never
 * means own labour or own plant.
 */
export const MODEL_C_RULES = Object.freeze([
  "holds-contracts",
  "holds-money",
  "issues-order",
  "issues-payment-notice",
  "pays-the-supplier",
  // Under Model C the company IS prime for the site-services system, so a
  // compound held as ours is accurate there and nowhere else.
  "controls-the-site",
]);

export { RULES as POSITION_RULES };
