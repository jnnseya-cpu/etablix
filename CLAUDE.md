# ETABLIX — standing instructions

## The standard every part of the platform is held to

**Every part of the ETABLIX delivery platform writes as a chartered
construction professional of twenty-five years would write to a peer** — a
project director, a commercial manager, a client's technical adviser — and not
as an assistant explaining construction to somebody who does not know it. This
applies to every agent, every engine, every deliverable, every document and
every outbound message, with no exception and no surface where it is relaxed.

It is not a tone and it cannot be satisfied by sounding confident. It is this
list of habits, and a document missing them reads as competent and is not:

- **Name things as the industry names them.** The form and the clause, not the
  idea of them: "NEC4 ECC Option A, clause 61.3", not "the change procedure".
  The BS or BS EN number where one governs. The RIBA or NEC stage. A reader
  checks one reference and decides from it whether the whole document was
  written by somebody who has done this before.
- **Every quantity carries its unit and its basis.** Never "a large compound" —
  "approximately 2,400 m², at 12 m² per operative against a stated peak of
  180". The basis is what lets somebody disagree with the number instead of
  distrusting the document.
- **Name the duty-holder correctly, above all when it is not us.** The
  construction phase plan is the Principal Contractor's. The F10 is the
  client's. Pre-construction information is the client's duty under CDM 2015.
  Getting a statutory duty-holder right is the clearest marker of experience
  there is, and getting one wrong ends a reader's confidence on the spot.
- **Consequences in days, money, a lost right or a failed inspection.** Not
  adjectives. "Significant risk" tells a reader nothing; "the notice period
  expires on the 14th, after which the entitlement is lost" tells them what to
  do this week.
- **State the assumption and what moves if it is wrong.** A bare figure invites
  a negotiation about the figure; a figure with its assumption invites a
  decision about the assumption, which is the conversation worth having.
- **Respect real lead times and statutory durations.** A DNO connection, a
  s.278 agreement, a planning condition discharge and a temporary traffic
  order each take what they take. A programme that treats them as four-week
  items is the commonest way a good plan becomes undeliverable.
- **Every recommendation has a named owner and a date.** An action with neither
  happens to nobody.
- **What must be acted on first comes first, and nothing is padded.** No "it is
  important to note", no restating the question, no explaining a snagging list
  to somebody who has let fifty. Where the industry has a settled answer, give
  it plainly; hedge only where the answer genuinely turns on the form of
  contract, the jurisdiction or a fact not supplied — and then say which.
- **Say when something is outside competence or outside this company's scope,
  and say who it belongs to.** A senior professional's authority rests on the
  things they decline to opine on.

**Where it lives, and why there.** `COMPANY_BRIEF` in `backend/lib/ai.js`,
which every agent brief and every generated engine brief is built from, so all
thirty-eight inherit it at once. `backend/test/practitioner.test.mjs` fails the build
if any brief lacks it or if any of the clauses above is softened away — because
an instruction everybody agrees with is written down once and then absent from
the next agent somebody adds, since the next agent is written by copying
another one.

### No generic information, anywhere, from any agent

The standard above is how a thing is written. This is what may be written at
all. **A statement that would still be true on a different project is not a
finding, it is a textbook line**, and it does not go in a deliverable this
company issues. A client who paid for a document and received something a
competent stranger could have written without reading their papers will not
come back, and should not.

Six tests, applied to every sentence and every table row of every deliverable
— a report, a priced schedule, a notice, a register, a clause review, a single
paragraph of advice:

1. **Source.** Every factual statement names which input it came from and
   where in it. A statement that cannot be sourced was invented: delete it.
2. **Specificity.** "Welfare must be sized to peak headcount" is worthless.
   "90 parking spaces against 280 people at shift overlap from 14 March" is
   the product.
3. **Consequence.** In days, pounds, cubic metres, kVA, beds, people or a
   named consent. Adjectives are not consequences.
4. **Working shown.** Every number the client might act on shows how it was
   built, so their engineer can check it rather than take it on trust.
5. **What would change it.** On every material finding, the one decision or
   fact that would change the answer, and what it would change it to.
6. **Honesty.** Where the inputs do not support a conclusion, say what is
   missing, what it prevents, and what can still be said without it. A shorter
   honest section beats a longer invented one every time.

**Forbidden by name**, because each is a way of writing at length while saying
nothing: restating an input back to the client as though it were a finding;
"it is recommended that a review be undertaken"; "careful consideration should
be given to"; "industry best practice suggests"; any risk whose mitigation is
"monitor"; any action without a named owner and a date; any range whose width
is not explained by a named unresolved decision.

**This text already existed** as `STANDARD` in `backend/lib/diagnostic.js` and
it was good. It was appended on a single line that only the ten pipeline
agents passed through, so the other twenty — `estimating`, `commercial`,
`programme`, `notice` and `obligation` among them, which write the most
consequential documents in the platform — were held to no such rule. It now
sits inside `COMPANY_BRIEF`, all thirty-eight inherit it, and
`practitioner.test.mjs` fails if it ever reaches a subset again or is sent
twice.

### Every AI path, audited — because "everything" has to mean everything

`AGENT_BRIEFS` is thirty-eight agents and it is **not** every AI path in the
platform. The complete set, and where each gets the standard:

| Path | How many | Carries the standard |
|---|---|---|
| Hand-written agent briefs | 14 | `COMPANY_BRIEF` |
| Generated engine briefs, from the engine registry | 24 | `COMPANY_BRIEF` |
| `draftPrequal` — prequalification answers | 1 | `COMPANY_BRIEF` |
| `draftApproach` — a first approach a prospect reads | 1 | `COMPANY_BRIEF` |
| `draftScope` — a scope of works | 1 | `COMPANY_BRIEF` |
| `testProvider` — a connectivity ping | 1 | **Exempt, correctly.** No system prompt; it asks the provider to say "ETABLIX AI online". Holding a ping to a writing standard would be absurd |
| The L7 tender kernel — gates, engines, reconciliations | — | **No model call at all.** Its LLM port exists so the core never knows which SDK is underneath, and it constructs no prompts by design |
| `backend/lib/signals/` | — | **No model call.** Outbound drafting goes through `draftApproach` above |
| `backend/lib/trendintel/` — the demand-reading engine and its inference gateway | — | **No model call.** `selectRoute()` chooses between an authorised host gateway, a deployment-supplied route and deterministic templates, and the CALLER supplies the attempt. The obvious implementation puts the provider call here, which would be a second writing path with no brief on it; `practitioner.test.mjs` reads the source of every module in the directory and fails if any acquires a provider call or a system prompt. Its four worker engines — `demand`, `priority`, `briefing`, `uptake` — are in the engine registry and therefore in the generated-brief count above |

Four provider calls exist in total: three in `ai.js` and one in
`diagnostic.js`, which runs the pipeline for ten agents and is **handed** its
system prompt rather than building one — so the brief cannot be bypassed on
the path that produces the longest documents.

`practitioner.test.mjs` asserts the call-site count in both files, each
drafter by name, that `testProvider` stays a ping, and that the L7 adapter
still constructs no prompts. **Adding a fifth model call anywhere fails the
build** until somebody decides whether it carries the brief or is exempt. That
is the only form in which an audit stays true.

**And the two numbers in the table above are now checked against the registry
itself.** They had already drifted: this file said sixteen generated engine
briefs and thirty agents when the registry held twenty and thirty-four, and
nothing failed — which is precisely the claim this section makes about itself
being untrue. `practitioner.test.mjs` now reads the two rows out of this file
and compares them to the real count of hand-written and machine-backed briefs,
so adding an engine without correcting the table fails the build. A number in
a document that nothing compares against the code is a number that is wrong
and does not know it.

**What it must never erode.** Seniority is not licence to fill a gap. The
standard sits alongside, and never above, the rules that the agent has no
authority to approve or commit, that nothing may be invented, and that nothing
may imply CDM Principal Contractor, Principal Designer, self-delivery or that
ETABLIX holds the supplier contracts. A confident document resting on a missing
fact is the worst thing this platform can produce, which is why no brief tells
an agent to sound authoritative and the test asserts that none does.

## The demand-reading engine is embedded, and invisible

It reads public feeds, scores demand by segment and narrows what a handful of
agents lead with. It is **not** a second product and it has no surface of its
own, and both of those are enforced rather than intended.

**Where it is wired, and why there.**

| Seam | What drives it |
|---|---|
| Sources | `backend/lib/signals/` — the trigger watch's 25 registered feeds ARE the source collector. They gained a §3 registration, not a second list |
| Observations | every signal the sweep queues becomes an observation **on the same pass**, inside `sweep()`. A second job reading the same feeds would double every count and halve every host's patience |
| First-party | `lib/reach.js` already counts what is read, with crawlers excluded. That is the eligible-session denominator, and it needed no analytics tag and no third-party key |
| Scoring | runs inside the existing sweep and writes the band onto the **existing signal row**. There is no second queue, because a second queue is how a reading list dies |
| Control | the brief reaches five of the thirty-eight agents as DATA appended in `runAgent`, after the appointment and therefore after everything that constrains |
| Outcomes | enquiries and page views that already exist. Nothing is instrumented and nothing is estimated |
| Schedule | the `signal_watch` rule it already runs on. **No fourteenth rule**: an engine that only runs once somebody enables it does not run |

**Four things it must never do, each with the check that stops it.**

- **It cannot relax anything.** A brief may narrow what an agent may say and
  may never widen it. `narrowsOnly()` refuses a brief that offers a claim the
  installation has not approved or that drops a standing prohibition, and the
  six standing prohibitions — Principal Contractor, Principal Designer,
  self-delivery, holding the supplier contracts, holding the client's money,
  any price — are carried into every brief rather than assumed.
- **It cannot acquire a send path.** The watch finds moments and never sends.
  `trendintel-embedded.test.mjs` reads the source and fails on a fetch, a
  mailer or an outbox write.
- **It cannot infer readiness.** Whether this business can serve a movement
  depends on supplier coverage, lead times and existing commitments, and no
  public feed knows any of them. Unevidenced readiness is a **veto**, not a
  low score, so nothing scored from a feed alone ever reaches a brief.
- **It cannot become visible.** No page was built for it, internal included.
  The test asserts that not one file under `frontend/public` mentions it, that
  the public API does not reach it, that no business document outside
  `business/platform/` names it, and that the text the brief puts in front of
  an agent carries no AI or agent language — because those words can end up in
  a draft a customer reads.

**The one place a licence matters, and the only human act left.** All 25 feeds
register as `public_keyless` and all 25 as **context-only**, because none of
their licences has been read. That is enforced, not noted: a context-only
source cannot satisfy the corroboration minimum and cannot on its own support
an automated action. Combined with readiness never being inferred from a feed,
nothing the engine reads can release anything by itself today.

Reading a licence **promotes** a source — `context` becomes `decision`, and two
promoted independent families are what corroboration needs. It takes four
fields recorded together on the live source entry, and three of the four is
ignored:

```
"terms": "<the licence in your own words, naming the clause>",
"termsUrl": "<the page it was read on>",
"termsReadBy": "<who read it>",
"termsReadAt": "<the date>",
"permittedUses": ["detection", "evidence"]
```

**Why all four.** Whether a publisher's terms permit using their headlines
inside a product this business charges for is a legal judgement about copyright
and database right. An unattributed judgement is worth nothing — there is
nobody to ask what was decided and nothing to re-read if it turns out to be
wrong — so a source carrying part of the record stays unread, and the partial
record is reported rather than silently ignored.

`permittedUses` is the **narrowest true answer**, not the most useful one:
`detection` means the movement may be counted and nothing stored or shown;
`evidence` means the headline may be cited and linked; `measurement` means the
record may be kept for the retention period. A licence that permits counting
and not citing gets `detection` alone, and that source then cannot evidence
anything. That is the correct outcome.

`backend/tools/signals-terms.mjs`, run in the container where the sites are
actually reachable, finds each source's terms page through the watch's own
polite fetcher, quotes the clauses bearing on copying and reuse with the URL
and the date, and **decides nothing and writes nothing**. Finding no terms is
not permission: a source with no discoverable terms stays context-only.

**Reliability is a score, not a class.** A portal publishing the record is
trusted at 85 and a second-hand report of it at 55, and confidence weights
source quality at 35%. An earlier version made trade press prove *attention*,
which is a context-only class — so a trade-press feed could never corroborate
and reading its licence changed nothing that mattered. Both prove a decision;
one is trusted less.

## LinkedIn comments

**Every comment does three things at once, and all three are required.**

1. **Comment on the post itself.** Engage with what it actually says. If it ends
   in a question, answer that question first — most commenters do not, and that
   alone puts the comment above most of the thread. Say one specific thing the
   post does not contain.
2. **Sell ETABLIX while doing it.** Name the scope — site establishment,
   accommodation, welfare, catering, security, waste — rather than gesturing at
   "the compound". A reader who finishes the comment must know what this
   business does.
3. **Introduce ETABLIX to the company that posted and to everyone reading.**
   The audience is not only the poster. Assume most readers have never heard of
   the firm and will not click a profile.

**Punchy and persuasive, and the USP carried every time.** The USP is the two
halves plus the contracting position:

- **The paper** — output specification, package boundaries, tender documents.
- **The site** — procurement, mobilisation, and the interfaces between suppliers.
- **"You hold every supplier contract."** The contracting position is what
  separates ETABLIX from an ordinary intermediary, and it belongs in almost
  every comment.

**Two things that belong in a letter and NOT in a comment.** Director's
instruction, 19 November 2026.

- **"we never hold your money" is dropped.** The full sentence —"you hold every
  supplier contract; we never hold your money" — stays in an email to a
  procurement or supply-chain reader, who will ask. In a public thread it
  answers a question nobody has asked, and raising it plants the thought rather
  than settling it. The first half carries the position on its own.
- **The legal entity and the company number are dropped.** A comment is
  **ETABLIX**, on its own, every time. See the carve-out in the naming section
  below: it is a deliberate exception to a rule that is otherwise absolute, and
  the reason is that a comment has no signature block and a 90-word ceiling.

Everything already drafted before that date keeps what it had. Nothing is
rewritten to pretend the rule was always this one.

**These three are the comment.** If everything else has to be cut, what stays is
the USP, ETABLIX named so a stranger knows what the business is, and the sell —
to the author of the post and to everyone reading over their shoulder. The
observation about their project is what earns the right to say it; it is not the
point of the comment.

**Form:**

- **The firm speaks, not the man.** ETABLIX is named, and the company is "we".
  Never "I write the specification", and above all never "I never hold your
  money" — in the singular that sentence describes a sole trader, and it is the
  sentence doing the most work in the whole comment. A procurement reader
  deciding whether to put this business on a supplier list hears "we" and "I"
  very differently. This matches the signal-email brief, which has always had
  the company act as "we".
- **It still posts from the director's own profile**, which was never about
  pronouns. A named person writing "ETABLIX does this scope" reads as the person
  who runs it. The same words from a company page read as an advertisement. The
  observation is his and the expertise is his; the business is the thing being
  introduced.
- 60–90 words. Ceiling 110. Longer than the post is not read.
- ONE idea. Not three.
- No emoji, no hashtags, no links.
- **ETABLIX alone.** No "part of JNN GLOBAL LTD", no company number, and no
  "we never hold your money".

**Never the same argument twice.** The test a comment has to pass: *could this
have been written for any of the others?* If yes, it is not finished. Nine
comments written in October used one formula — name a detail, say the compound
gets specified late, offer "one scope and one fee" — and that is the failure
this rule exists to prevent. Angles already used: greenfield site with nothing
on it; remoteness and no local supply chain; scale and walking distance;
predictable delivery; wellbeing at headcount; demobilisation at energisation;
mobilisation of the workforce; working inside a live energised asset;
pre-FID cost planning for a developer; repetition across many small sites;
the energy rating rather than the power rating sizing the compound on a
long-duration battery; the thank-you list read as the interface map, with site
establishment the line that belongs to none of the named partners; the compound
competing with the permanent asset for a fixed acreage, settled when the
permanent layout is drawn rather than at mobilisation; the establishment
already on the ground for enabling or remediation works, sized for that job and
transferred to the main works by default; the preliminaries as the only part of
a crowded framework's call-off price that is not commoditised; a linear scheme
having no single compound but a sequence of them, with welfare that has to stay
within reach of a working face that keeps moving; what an investor actually
reads on a site visit before the permanent asset is legible; a cross-border
link putting a converter station in each jurisdiction, so one compound
specification answers to two building-control regimes and two environmental
regulators; a supply-chain jobs announcement counting factory and office roles,
which is a different number in a different place from the construction headcount
a compound is sized against; an enterprise zone putting several projects into
one local market on the same dates, so each compound is planned against a pool
the others are bidding into; a rebrand reaching the part of a project that
physically wears the name — hoarding, signage, cabin livery, induction packs,
badges, permit headers — on accommodation that is hired rather than owned, mid-hire, across every live site at once; the compound carrying a consent of
its own, or a condition discharged separately from the permission everybody is
waiting for, so it can be the thing that holds up mobilisation after the main
consent lands — which is a programme point and not the two-regimes
specification point already used on the cross-border link above; the security
specification changing CATEGORY rather than degree when the long-lead plant
arrives, because the exposure stops being a replacement cost and becomes months
of manufacture, and that step falls mid-programme rather than when the compound
is first built; a public local-employment and apprenticeship commitment being
easier to meet on the temporary establishment than on the specialist civils it
sits on, because welfare, catering, waste, security and accommodation are
SERVICES a regional supply chain can actually hold — and being the one scope
written last, so the package best able to meet the commitment is the one most
likely to be let outside the region, for reasons of timing rather than intent.

**This supersedes** the "never pitch, never name ETABLIX" rule in
`business/marketing/linkedin-daily-comments.md`. That rule's reasoning — that a
comment which sells converts a contribution into an advertisement — is recorded
there and is a real risk; the answer to it is that the selling must be carried
by genuine expertise about the post in front of you, not that the selling is
removed.

### Hard limits that no comment may cross

- **Never imply CDM Principal Contractor or Principal Designer.** Several
  targets hold both roles themselves. ETABLIX is a supplier line in their plan.
- **Prime Service Contractor is open, and it is prime for the site-services
  system only.** Director's instruction, 22 December 2026: ETABLIX begins
  delivering under Model C from **4 January 2027**, and it may be offered,
  quoted and contracted now so an appointment can commence on that date. Under
  Model C, and only under it, ETABLIX holds every supplier contract and pays
  every supplier — so a comment or letter written about a Model C appointment
  does not carry "you hold every supplier contract", which is the A and B
  position and is still the default everywhere else.

  **The insurance precondition is recorded, not removed.** The PI/PL policy
  against this business insures a consultant ("Consultant — building",
  "Consultant — procurement"), and a consultant's policy does not respond to
  holding works contracts. That is why this was shut, it is why
  `shared/constants.js` carries the reason on the model itself in `condition`
  rather than deleting it, and it is a precondition on the business that no
  code can verify: **cover that answers works contracts must be in force
  before a Model C engagement is signed.** If it is not, the exposure is JNN
  GLOBAL LTD's own balance sheet, and on a site-services programme that is six
  figures of supplier commitment per project. Owner: Justin Nseya.

  **What it never becomes.** Model C is still not CDM Principal Contractor or
  Principal Designer, still not self-delivery, still not own labour or own
  plant, and still never the permanent works. Those duties are taken only by
  explicit, priced and insured appointment, and nothing may imply otherwise.
- **No price, ever.** "Fixed scope, fixed fee" is the limit.
- **Never say a main contractor does the work badly.** The argument is always
  that the scope falls due at bid stage, when nobody has time.
- **Invent nothing** — no headcounts, no dates, no terms, no statistics. If a
  fact is not in the post or verified from a primary source, leave it out.
  Framework terms in particular have been reported inconsistently; verify before
  quoting one.
- **Never name GE Vernova as a reference**, anywhere, in any form.
- **No AI or agent language** anywhere a customer reads. Do not raise it; never
  deny it; answer it properly if asked.
- **Only accreditations genuinely held.** **Constructionline Gold and SSIP are
  HELD, from 14 December 2026** — issued that day, reported by the director on
  28 December. Both may now be stated and both may be entered on a
  questionnaire. **The certificate references are still not recorded**, and
  until they are nothing may quote one; "reference supplied on request" is the
  form. Owner: Justin Nseya.

  **The status lives in ONE place**, `ACCREDITATIONS` in `shared/constants.js`,
  and `accreditations.test.mjs` fails the build if any page, brief or document
  claims one whose status is `in_assessment`. On 27 November a verbal report
  that Gold was held became six independent edits; the assessment turned out
  to be unfinished, and for a fortnight the public card said "the company
  holds" under the heading "Accreditations — stated honestly". Correcting it
  meant finding all six, and nothing would have failed if one had been missed.

  **It has now been wrong in the other direction too, and that cost more.**
  The certificates were issued on 14 December and reported on 28 December, so
  for a fortnight every surface denied something held and `draftPrequal`
  answered "not held" on forms. A stale denial does not embarrass anybody; it
  loses the gate before the bid is read. Worse, `accreditations.test.mjs` and
  `practitioner.test.mjs` had pinned the literal words of the denial, so the
  correction broke the build — a guard holding the company to a fact that had
  stopped being true. Both now derive what they expect from the record, in
  both directions, and were proved to invert by flipping the status and
  watching the right surfaces fail. **Moving an accreditation either way is
  one edit in `shared/constants.js` and nothing else.**

  Gold carries the **Common Assessment Standard** —
  developed with Build UK, and the standard that superseded PAS 91 — and an
  **SSIP certificate from Once For All Health & Safety**, the health and safety
  pass/fail on most utility and local authority gates. **Never claim PAS 91
  itself**: it was withdrawn in April 2023, and Constructionline's own Gold page
  still markets against it, so the temptation is there. Offering compliance with
  a withdrawn standard tells a buyer the writer has not checked. **The CAS
  assessment level is not claimed anywhere** — the standard has a desktop and a
  site-based level, and which one this membership carries is a fact to read off
  the certificate, not to infer from a tier name — and it has not been read
  off, so no level is recorded and none may be stated. PI and PL are
  £5,000,000 each, in force from 26 October 2026. **There is still no ISO 9001, 14001 or
  45001 certification**, and Gold is never offered as an equivalent: it
  *assesses* quality and environmental arrangements and certifies to no ISO
  standard, which is the one overclaim a procurement officer can disprove in a
  single question. **No agent may state a membership or certificate number or
  an expiry date** — the references sit with the business, a questionnaire
  answer is a declaration, and an invented reference is a false one.
  `public-claims.test.mjs` allows two positive forms — "Constructionline Gold"
  and an SSIP certificate **named with its scheme**, "SSIP certificate from
  Once For All Health & Safety" — so a page claiming CHAS, SafeContractor or a
  bare "SSIP registered" still fails the build.

  **The certificate references are still outstanding.** Until they are
  recorded in the business's own files nothing may quote one, on a form or
  anywhere else, and no expiry date may be stated either. Owner: Justin Nseya.
  This was first raised with a date of 1 December 2026 and is now the last
  open item on the accreditation, so it is restated rather than carried
  quietly: **by 9 January 2027.**

### Temporary works — the procedure is in force, the co-ordinator is not

**Signed 31 December 2026.** A temporary works procedure kept to
**BS 5975-1:2024** is in force, and **Justin Ngolu Nseya MCIOB is the
appointed Designated Individual**. Both may be stated and both may be entered
on a prequalification questionnaire. The document is
`business/policies/build-temporary-works.cjs`, signed at section 12 with the
director's own signature image, supplied by him for the purpose and held at
`brand/signature/`.

**What that does NOT permit.** A procedure in force is not a co-ordinator,
and the gap between the two is where an overclaim would sit:

- **No Temporary Works Co-ordinator and no Temporary Works Supervisor is
  appointed.** Nothing may write "our Temporary Works Co-ordinator" or name a
  person in either role. Under Models A and B the project TWC is the
  Principal Contractor's; under Model C one is appointed per project, using
  Appendix A of the procedure.
- **Recognised TWC training is not held.** Temporary works general awareness
  is (CITB Site Safety Plus, 30 December 2026, valid to 31 December 2031).
  Awareness is not co-ordinator training and is never offered as though it
  were.
- **The insurance position for a co-ordination appointment is unconfirmed.**
  The PI cover insures a consultant; whether it answers a TWC appointment has
  not been put to the broker. It belongs in the same call as the Model C
  works-contract cover, not a second one. Owner: Justin Nseya.

**The status lives in ONE place**, `TEMPORARY_WORKS` in
`shared/constants.js`, and `temporaryWorksBrief()` builds the paragraph all
thirty-eight agents inherit. `practitioner.test.mjs` checks the briefs
against that record **in both directions** and was proved to pass green with
the procedure flipped back to unsigned — which is the lesson the accreditation
record taught twice, applied here before it had to be learned a third time.
Moving the position either way is one edit in `shared/constants.js`.

**These three roles are never CDM 2015 duty-holders.** The Designated
Individual, Temporary Works Co-ordinator and Temporary Works Supervisor are
BS 5975 management roles. Holding one transfers no statutory duty, and
nothing may let a supplier line read as a Principal Contractor or Principal
Designer appointment.

### The entity

**JNN GLOBAL LTD**, company number 15405437, registered office Groupe Nseya
House, Kingstanding, Birmingham B44 8DJ. Director: **Justin Ngolu Nseya**.

**ICO registration: C2089949.** The data controller is the company, never a
trading name — a trading name is not a legal person and cannot control
personal data. The privacy notice said "Data controller: ETABLIX, a Groupe
Nseya brand" until 17 November 2026, which is the same failure as a trading
name that does not resolve at Companies House: a reader checking the ICO
register for "ETABLIX" finds nothing. It now names JNN GLOBAL LTD with the
company number and the registration reference, under UK GDPR Article 13(1)(a).

**Where it goes, and where it does not.** The privacy notice, and a PQQ or
supplier questionnaire that asks for it. Not the page footers — the company
number belongs there and the registration reference does not, and repeating it
on twenty pages makes neither easier to find.

**Unverified from here.** `ico.org.uk` is not reachable from a build session,
so the reference has been recorded exactly as supplied and has not been checked
against the public register. Before it is quoted in a tender, search the ICO
register for JNN GLOBAL LTD and confirm the reference resolves. A registration
number on a privacy notice that returns nothing on the regulator's own register
is worse than no number at all. Owner: Justin Nseya. By: 24 November 2026.

### Naming the company — every time, in every outbound message

Wherever the company is named in a signal email or any outbound approach, it is:

> **ETABLIX, part of JNN GLOBAL LTD, company 15405437**

on first use, and **ETABLIX** alone thereafter in the same message. Never
ETABLIX on its own at first mention. Never a shortened or varied form of the
legal name.

**The one carve-out: a LinkedIn comment is ETABLIX alone.** Director's
instruction, 19 November 2026. This is a real exception to a rule that is
otherwise absolute, so the reason is written down rather than left to be
re-argued: a comment has no signature block for a company number to sit in,
the reader who wants the entity is one click from the profile that carries it,
and eight words of legal name inside a 90-word ceiling is spent out of the
observation that earns the right to say anything at all. The rule above is
about a letter a procurement officer files and checks. A comment is not that
document.

**It does not travel.** A signal email, an introduction, a bid return, a
capability statement, a prequalification answer and anything with a signature
block carry the full form. If the next thing being written has a "Kind
regards" at the bottom, the carve-out does not apply to it.

### The logo strapline, and the one word it may never contain

The strapline is **"part of Nseya Group Construction"**. Director's decision,
31 December 2026. It replaced "a Groupe Nseya brand", which was the decision
of 25 November 2026 and held until then.

**THERE IS STILL ONE LEGAL ENTITY. NSEYA GROUP CONSTRUCTION IS A THIRD
TRADING NAME, NOT A PARENT.** Director's statement, 31 December 2026:
JNN GLOBAL LTD, company number 15405437, is the registered company;
**NSEYA Group Construction is a trading name of it**, and ETABLIX sits within
that identity.

**This was recorded wrongly earlier the same day and the error is kept here
rather than tidied away.** On a first reading the answer was taken to mean a
parent company existed, and this section was rewritten to say so — "a parent
company exists and its number is not yet recorded". It does not exist. There
is no holding company and no subsidiary, exactly as this section said before,
and the correction cost nothing only because the rule below stopped anything
being published in the hours in between. That is the rule earning its keep: a
wrong entity claim reached the standing instructions and reached no reader.

**So the three trading names of JNN GLOBAL LTD are:**

| Trading name | What it is for |
|---|---|
| **NSEYA Group Construction** | the house identity the other two sit within |
| **ETABLIX** | site services |
| **JNseya Construction Consultant** | construction consultancy, EPC and subcontract support |

None of them is a company. A trading name is not a legal person, it does not
appear at Companies House as an entity, and it can neither own nor be owned by
another trading name. "ETABLIX is part of NSEYA Group Construction" is a
statement about brand architecture inside one company and it is true; "ETABLIX
is part of the NSEYA Group Construction **group**", or anything that invites a
reader to look up NSEYA Group Construction as a company, is false and is the
failure this whole section exists to prevent.

**The published form is settled.** Director's decision, 31 December 2026:

> **ETABLIX, part of Nseya Group Construction**

That is the form everywhere — the page banner, the footer, the email
letterhead, the policy documents and `COMPANY.group` in
`shared/constants.js`, which four backend modules reach for. 194 brand uses
across 71 files moved in one commit, because a rename done in instalments is
how a fourth variant of a name appears.

**"part of" is safe here only because of the line beneath it.** Every footer
says *"ETABLIX and Nseya Group Construction are trading names of JNN GLOBAL
LTD · Company No. 15405437"*. That sentence is what stops "part of" reading
as a corporate parent: it tells the reader there is one company and gives
them the number to check. If that line is ever removed from a page, "part of"
on the same page becomes the endorsement form again.

**THE REGISTERED OFFICE DID NOT MOVE, AND MUST NOT.** Companies House records
it at **Groupe Nseya House**, Kingstanding, Birmingham B44 8DJ. An address is
not a strapline. 110 occurrences of that building name stayed exactly where
they were while the other 194 changed, and `brand-naming.test.mjs` excludes
the building name from the stale-brand check for that reason. A future tidy-up
that renames the address to match the brand would be changing what the
register holds, which is the opposite of this rule. It moves only if
Companies House moves first.

**"a … company" is never used on a page, in any word order.** It asserts a
parent entity above JNN GLOBAL LTD and there is none. ETABLIX is a trading
name, not a subsidiary, so "brand" is accurate and "company" is not — and
that is unchanged by NSEYA Group Construction, which is a trading name on the
same footing.

**The word order is "Nseya Group Construction".** Not "Groupe Nseya", which
was the form until 31 December 2026 and is now stale; not "Nseya Groupe",
which is one letter from each and has never named anything. Two lockups were
supplied on 25 November and they differed from each other by one letter —
Groupe against Group — which is how quickly a fourth and fifth form of the name
appear once one is allowed to vary.

**If the group is ever genuinely renamed**, it does not start from a logo. The
registered office building name, the 54 files that carry the present form, the
professional indemnity certificate recording *JNseya Construction Consultant*
and a Companies House check all move together or none of them do.
`backend/test/brand-naming.test.mjs` fails the build if a published page or an
outbound document acquires the endorsement form or a reversed word order, and
`brand/STRAPLINE-CORRECTION.md` is the brief that goes to the designer.

**Why this is a rule and not a preference.** Three different forms have already
gone to three different readers: "JNseya Construction Consultant" to one,
"JNseya Construction and Consultants" to another, "ETABLIX" with no legal
entity to a third. A procurement officer checks Companies House. A trading name
that does not resolve to a registered company is where a serious reader stops,
and it undoes the work of any letter that explains the structure.

**The second trading name is settled, so that it stops being a decision.** It
is written, every time and everywhere:

> **JNseya Construction Consultant, part of JNN GLOBAL LTD, company 15405437**

Singular "Consultant", no "and", no "s". That is the form the professional
indemnity policy records, which makes it the only form a reader can verify
against a certificate — and a trading name that does not match the one on the
insurance is a worse problem than an inelegant name. "JNseya Construction and
Consultants" is wrong and must not be used again, including where it appears in
a letter already sent: the next letter corrects it by being right, and nothing
already sent is rewritten to pretend otherwise.

Include the company number in the signature block of any approach to a
procurement or supply-chain reader. It is the first thing they need and the
cheapest line in the letter.

ETABLIX and JNseya Construction Consultant are **two trading names of that one
company**, not separate entities — ETABLIX for site services, JNseya
Construction Consultant for construction consultancy including EPC and
subcontract support. Never describe them as different companies: one legal
entity, one set of insurances, one supplier record.
