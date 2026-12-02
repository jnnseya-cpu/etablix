# Zero Harm — the draft, why it cannot go out, and the version that can

**Supplied:** 2 December 2026.

> Zero Harm. Everyone who works on, visits or lives next to our sites goes home
> unharmed. One policy across all ETABLIX sites, and for every subcontractor we
> appoint.

**The ambition is right and is kept.** The mechanism is not ours to claim.

---

## Why it cannot go out as written

**It contradicts the company's own health and safety policy**, which is the
strongest objection available because it is checkable in one file.
`business/policies/build-health-safety.cjs` says:

> "Comply with the rules of **every site we enter**, and with the instructions
> of **the contractor in control of it**."
>
> "Nothing in this policy, and nothing in any report, inspection record or
> advice the company issues, **transfers a client's or a contractor's own
> statutory duties to ETABLIX**."

"Our sites" and "all ETABLIX sites" assert the opposite of both sentences.

**Three specific problems, in the order a reader would find them.**

| In the draft | What it asserts | Why it is wrong |
|---|---|---|
| "our sites", "all ETABLIX sites" | that this company is in control of a construction site | Control of a site is the Principal Contractor's position under CDM 2015. Several clients hold that role themselves, and a supplier claiming it is competing with its own customer |
| "one policy across all ETABLIX sites" | that ETABLIX imposes site rules | Site rules and the construction phase plan are the Principal Contractor's. A policy "across sites" is that appointment by another name |
| "every subcontractor we appoint" | that ETABLIX holds the supplier contracts | The client holds every supplier contract. The professional indemnity policy in force insures a consultant and does not respond to holding works contracts |

**And a reader would test it in one question.** A procurement officer reading
"everyone who works on our sites goes home unharmed" asks which sites, and the
answer is none — which is where their confidence in the rest of the document
stops. A safety claim that collapses on the first question is worse than no
safety claim, because safety is the one subject on which a reader assumes you
are being precise.

## The version that can go out

> **Zero harm.** Everyone who works on a site, visits it or lives next to it
> should go home unharmed. We do not control those sites and we do not appoint
> the supply chain — a contractor is in control, and the client holds every
> supplier contract. What we control is the specification and the shortlist.
>
> **In the specification.** Where ETABLIX prepares a specification relating to a
> structure it is a designer under CDM 2015, and regulation 9 applies:
> foreseeable risk is designed out on paper, or reduced so far as is reasonably
> practicable, before anyone is on the ground. Vehicle and pedestrian
> separation, welfare sized to peak headcount, lighting levels, temporary
> electrical distribution and the compound layout itself are settled at that
> stage or they are settled by an incident.
>
> **In the shortlist.** No supplier reaches a client's enquiry list without a
> current SSIP-recognised assessment and a RIDDOR record we have read.
>
> **On someone else's site.** We comply with the rules of every site we enter
> and with the instructions of the contractor in control of it. Nothing we issue
> transfers a client's or a contractor's statutory duties to us.

**95 words in the opening three paragraphs, and it survives the first question.**

## Why this is the stronger document, not the weaker one

The draft claims authority over sites. This claims authority over **the two
things that decide more about site safety than any policy statement**: what is
specified, and who is on the list. Both are genuinely ETABLIX's, both are
checkable, and neither can be taken away by a procurement officer with one
question.

**The CDM designer point is the part that earns the reader.** Under CDM 2015
regulation 2(1) a designer is anyone who prepares or modifies a design in the
course of a business, and "design" expressly includes specifications. Writing an
output specification for site accommodation and a compound layout is therefore
very likely to make ETABLIX a **designer** — not Principal Designer, not
Principal Contractor — carrying regulation 9 duties to eliminate or reduce
foreseeable risk. That is a real statutory duty this company plausibly holds,
and naming it correctly does more for credibility than claiming a site.

**Whether a given commission makes ETABLIX a designer turns on what is actually
specified**, so the policy says "where ETABLIX prepares a specification relating
to a structure" rather than asserting it of every appointment. A blanket claim
to be a designer on work that involves no design would be the same error in the
opposite direction.

## The guard did not catch this, and that is the second finding

The draft ran clean through `checkPosition` on 2 December. Two separate holes:

- **Nothing covered site control at all** — the claim a safety policy reaches
  for first. `controls-the-site` now fires on "our sites", "all ETABLIX sites"
  and "the compounds we operate", and deliberately does **not** fire on "every
  site we enter", "any site or premises" or "the client site", because the
  policy that gets this right must not fail the guard protecting it.
- **`holds-contracts` only matched one word order.** It fired on "we will
  appoint the subcontractors" and missed "every subcontractor we appoint" — the
  same claim with the clause reversed, which is how a person actually writes it
  in a sentence. Both orders now fire.

Ten rules. Added to `MODEL_C_RULES`, because under Model C a compound held as
ours is accurate — and nowhere else. The draft itself is now a test case, so
this exact sentence can never pass again.

## Owner and date

The replacement wording is a decision for the director before it goes on a page
or into a policy pack. Nothing has been published. **Owner: Justin Nseya. By:
8 December 2026.**
