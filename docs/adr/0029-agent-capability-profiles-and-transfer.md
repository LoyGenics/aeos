# ADR-0029: Evidence-backed agent capability profiles and capability transfer

- Status: Proposed
- Date: 2026-12-01
- Deciders: Knowledge & Skills / Core API engineer (v5 workstreams W2 promotion and W3); integration lead to accept
- Builds on: [ADR-0020](0020-evidence-gated-lesson-lifecycle.md) (independence, held-out evidence, problem codes), [ADR-0028](0028-security-advisories-relevance-and-ai-academy.md) and its 2026-12-01 amendment (Academy practice assignments) · Keeps: [ADR-0011](0011-standards-and-skills-os.md) (skills live in the registry), [ADR-0012](0012-continual-experiential-intelligence.md) (experience is evidence, not instructions), [ADR-0018](0018-standing-approval-policies.md) (only people approve)

## Context

Verified facts (this worktree, branched from `codex/aeos-v5` at `b284143`, 2026-12-01):

- `agents.profile` (jsonb) records staffing only. Nothing records what an individual
  agent can do: `Capabilities::Capability` / `capability_ownerships` are what an
  **org unit** is accountable for, and the agent page labels them "not verified
  individual skills".
- ADR-0028's amendment links a learner and a brief to a draft practice Work Order
  (`academy_practice_assignments`) and states that "Work Order acceptance alone does not
  record a capability assessment. Dedicated held-out practice, evidence-backed
  proficiency, promotion and ongoing capability monitoring remain open."
- Skills exist only as Standards registry items (`skills/*/skill.yaml` imported into
  `Standards::RegistryItem`, ADR-0011); a skill name says nothing about any agent.
- core-api already has the pieces a capability needs as evidence: Work Orders and their
  human acceptance (independent reviewer enforced by `WorkManagement::Lifecycle`), agent
  runs with finalized, contract-validated execution metadata (backend, model, tools,
  standards lock, `research.data_origin`), sealed episodes with regressions, lesson
  versions with digests, usage events, the append-only guard, the audit log and the
  outbox. `Aeos::ExperienceInvariants::SECRET_PATTERNS` is the shared credential scan.
- No portable description of a capability existed, and nothing moved knowledge between
  agents, companies or AEOS environments.

Engineering judgment: proficiency must be a fact derived from recorded work judged by a
person who did not set it up, exactly like lesson verification (ADR-0020); a transfer can
only move *procedural knowledge and its provenance*, so the recipient has to prove it again.

## Decision

1. **Agent skills** (`agent_skills`, `Capabilities::AgentSkill`, in the Capabilities
   context next to — and without changing — org-unit capabilities). One live skill per
   agent and key (partial unique index). The key is a released Standards registry skill
   (pinned to its registry version) or an enterprise capability key. Status:
   `candidate → assessed | verified → operational`, plus `suspended` and `revoked`;
   origin `practice | transfer | inherited` (`inherited` is reserved: nothing produces it
   yet). Every change appends an `agent_skill_events` row, an audit event and an
   `agent_skill.status_changed` outbox event.
2. **Proficiency is derived, never stored or claimed**: from the skill's latest
   assessment, `unassessed` unless it passed; `demonstrated` below 5 held-out cases,
   `proficient` from 5 (`Aeos::CapabilityGates.proficiency`).
3. **Academy integration (runtime consumer).** `POST /agents/{handle}/skills` opens a
   candidate from an Academy practice Work Order of that learner that a person accepted
   (accepted or delivered). The practice Work Order, the learner's completed production
   runs on it and its production episodes become `capability_evidence` (purpose
   `practice`). At least one production run is required; `synthetic_fixture` and research
   runs are ignored (and listed in the opening event). People and services with manage
   rights may open a skill; AI principals may not.
4. **Capability evidence** (`capability_evidence`, append-only) links a skill to one
   record (practice Work Order, agent run, episode, lesson version, operational outcome,
   regression) with the canonical facts read from it and `digest = sha256(canonical JSON)`.
   The table accepts only `data_origin = production` (CHECK). `POST …/evidence` records an
   operational outcome (a completed production run of the agent in the skill's company and
   the sealed episode including it) or a verified/promoted/monitored L1+ production lesson
   version. People, services and AI principals with manage rights may record evidence;
   evidence never changes proficiency.
5. **Held-out assessment and the verification gate** (`capability_assessments`,
   `capability_assessment_cases`, append-only; `Aeos::CapabilityGates.check_assessment`
   over `Capabilities::SkillFacts`). Each case is a Work Order key of the skill's company
   (keys of other companies resolve like unknown ones: `assessment.case_not_found`),
   decided (`accepted`, `delivered`, `rejected`, `failed`), with a completed run of the
   agent that **authored** a recorded episode of it. The run must be one of the episode's
   executions, and the episode must list the agent as `author` or `repairer`.
   `assessment.case_not_authored` refuses work the agent only reviewed or analysed; the QA
   run is also an execution of the episode. This rule came from the integration review.
   Only production data counts (`assessment.case_synthetic_fixture`,
   `assessment.case_not_production`), and not already evidence of the skill
   (`assessment.case_is_practice_evidence`). The assessor must be a **person**
   (`assessment.assessor_not_human`) who did not assign the practice, open the skill,
   import it or export its package (`assessment.assessor_not_independent`). Integrity
   problems reject the request and record nothing. A case passes when its Work Order was
   accepted/delivered, no episode the agent authored recorded a regression, and every such
   episode is accepted with all criteria passing. The assessment passes at ≥ 4/5 passing cases
   (integer arithmetic) with zero regressions — also a CHECK on the table. A pass verifies
   the skill (`verified_by`, `verified_at`); a failure is kept as a negative result and the
   skill is `assessed` (still `unassessed`). The assessment stores the environment
   fingerprints of the assessed runs (backend key, provider/model, tool set, standards lock
   digest, domain = company category or key) and their usage cost, `unknown` when none.
6. **People decide** the rest (`POST …/transitions`): `verified → operational`
   (promotion), suspend and revoke (reason required). `transition.not_human`,
   `transition.requires_assessment`, `transition.not_allowed`, `transition.reason_required`.
7. **Monitoring.** Outcome evidence keeps flowing after verification. An outcome whose
   episode lists a regression is recorded as `regression` and suspends a verified or
   operational skill; a suspended skill returns to `verified` only through a new passing
   held-out assessment.
8. **Agent capability profile versions** (`agent_capability_profile_versions`,
   append-only, `aeos.agent-capability-profile/v1`): appended in the same transaction as
   every status change, a snapshot of the agent's live skills (status, proficiency,
   evidence and assessment ids, assessed environments, known weaknesses from failed
   cases), validated against the contract, `digest = sha256(canonical JSON)`. No
   timestamps inside the document, so the digest depends on content only.
   `GET /agents/{handle}/capability_profile` returns current skills and version history;
   a snapshot naming a company the caller cannot see is withheld (digest still shown).
9. **Capability package** (`aeos.capability-package/v1`, `capability_packages`,
   append-only). A person with manage rights exports a `verified` or `operational` skill
   (`export.not_human`, `export.skill_not_verified`, `export.no_passing_assessment`). The
   document carries the skill definition (key, registry version and digest), the content
   of verified/promoted/monitored lesson versions attached as evidence (`authority:
   data_only`, each with the source version digest and a content digest), required
   standards (standards lock digests of the verified runs and registry refs of L2/L3
   lessons), evaluation-suite descriptors (case ids and acceptance criteria only — never
   hidden oracles, expected outputs or transcripts; the schema forbids other members),
   dependencies (tools, runtimes, registry items), compatibility (the verified
   environments), provenance (source enterprise, company, department, agent handle, skill
   id, origin, assessment ids, evidence digests, exporter, practice cost or `unknown`) and
   scope (`agent | department | company | enterprise | portable`), with `digest` over the
   canonical JSON of the rest. Export is refused when any text matches the shared
   credential patterns (`export.secret_detected`) or contains an e-mail address or a
   member named like personal/customer data (`export.private_data`) —
   `Capabilities::ContentScreen`.
10. **Transfer** (`capability_transfers`, `POST /capability_packages/import`). A person
    imports a stored package (`package_record_id`) or a document (another environment).
    Checks: schema (`package.schema_invalid`), digest and lesson content digests
    (`package.digest_mismatch`), content screen (`package.secret_detected`,
    `package.private_data`), origin (a document naming this enterprise must be a package
    exported here: `package.unknown_origin`), scope (`scope.not_transferable`,
    `scope.department_mismatch`, `scope.company_mismatch`; another environment requires
    `portable`: `scope.not_portable`), quarantine (`package.quarantined`) and authority:
    a package from a company the caller cannot see is not found (404); otherwise manage
    rights on the recipient company and, across companies, on the source company too
    (403). Recipients are one agent, all agents of an org unit, or all agents of a
    company; the source agent and agents already holding the key are skipped. Each
    recipient gets a **`candidate`** skill (origin `transfer`, never verified on import)
    and a transfer `pending_assessment` recording the compatibility differences between
    the package environments and the recipient's most recent production run, and cost
    (`source_practice`, `recipient_assessment`, `unknown` where not recorded).
    The recipient's own held-out assessment decides: a pass makes the transfer
    `recognized`; a failure makes it `rejected`, sets `negative_transfer` and revokes the
    candidate. Later regression evidence suspends the operational skill and marks the
    transfer `regressed_at`; a person may then **quarantine** the package for that
    company (blocks re-import there and recognition of pending transfers; suspends a
    verified/operational recipient skill) and **roll back** the transfer (recipient skill
    revoked; a regressed transfer counts as negative). `transfer.not_human`,
    `transfer.reason_required`, `transfer.already_quarantined`, `transfer.not_rollbackable`.
11. **Between environments**: `bin/rails aeos:capabilities:export` / `:import` move a
    package file; the operator names the acting person (`AS=email`) and the tasks apply the
    same policies, gates and checks as the API.
12. **Contracts**: `packages/contracts/schemas/capability/` (package and profile with
    valid/invalid examples; contract tests check example digests, that a schema-valid
    package with a credential is caught by `scanSecrets`, and that the two fingerprint
    definitions match), four event schemas (`agent_skill.status_changed`,
    `capability_assessment.recorded`, `capability_package.exported`,
    `capability_transfer.state_changed`), each published by core-api, and the OpenAPI
    paths (`/agents/{handle}/capability_profile`, `/agents/{agent_handle}/skills[/{id}[/
    assessments|/evidence|/transitions]]`, `/capability_packages[/{id}|/import]`,
    `/capability_transfers/{id}[/quarantine|/rollback]`). Refusals are 422 problem+json
    with codes in `errors.problems`.

Invariants (enforced by the database where expressible): tenant-owned tables carry
`enterprise_id` with composite foreign keys; history tables are append-only
(`Governance::AppendOnlyGuard`, 6 tables added); only production evidence; a passed
assessment satisfies the 4/5 and zero-regression rule; one live skill per agent and key;
practice skills reference their assignment; quarantine and rollback records are complete.

## What is and is not verified

- **Tested** (automated, this worktree): the gate rules (pure unit tests), the practice →
  candidate → independent assessment → verified → operational path, refusals of
  self-verification, AI and service assessors, reused practice, undecided/other-company/
  other-agent/synthetic cases, synthetic and foreign evidence, profile digest stability
  and append-only triggers, export/import with tampered, forged, secret-bearing, private
  and out-of-scope packages, cross-company authority (404/403), recognized and rejected
  transfers end to end through the API, regression → suspension → quarantine → rollback,
  tenant isolation, and an export/import between two enterprises through the rake tasks.
- **Not live verified**: no real agent has practiced, been assessed or received a
  transfer; the workflow worker does not call these endpoints; package lessons are stored
  and served (`GET /capability_transfers/{id}`, `data_only`) but **no runtime supplies them
  to a recipient agent's context yet**.
- **Not independently reviewed** (no QA pass on this design yet).

## Known limitations

- A package transfers procedural knowledge (lesson content, criteria, provenance), never
  model weights or tacit behaviour: recognition is only as good as the recipient's own
  held-out work, which is why import never verifies.
- Verification requires a person's assessment; there is no automated evaluator, and held-
  out cases are ordinary decided Work Orders, so the assessor chooses them (the gate checks
  they are admissible, not that they are representative).
- Packages from another environment are integrity-checked (digest) but not authenticated:
  there is no signature or trust root, so provenance from another environment is a claim.
  Same-enterprise packages are matched to the stored export.
- The private-data screen is heuristic (member names and e-mail addresses); it does not
  detect names or other personal data in free text.
- Compatibility is recorded, not enforced, and compares with one recent production run.
- `inherited` origin and organization-change carry-over of skills are not implemented.
- Cost of the export/import itself is not measured (`unknown`).

## Alternatives considered

- **Store proficiency on `agents.profile`**: a claim without evidence, mutable and
  unversioned; rejected — proficiency is derived from assessments.
- **Reuse lessons as skills**: lessons are content about work; a skill is an agent's
  demonstrated ability. Lessons are attached as knowledge evidence and exported instead.
- **Verify on import when the package is verified**: would let a capability pass to an
  agent that never did the work (and across models/tools); rejected — the recipient
  re-earns it.
- **Signed packages**: the right next step for cross-environment trust, but no key
  management exists in AEOS; recorded as a limitation.
- **Let an independent AI evaluator verify**: conflicts with "agents never approve"
  (ADR-0012/0018/0020); AI and services may record evidence only.

## Consequences

- An agent's capability profile is now a versioned, digest-checked record of what it
  has demonstrated, under which environments, with known weaknesses.
- Academy practice has a promotion path; acceptance alone still verifies nothing.
- 8 tables, 13 API operations, 4 events. The integration lead updates status documents.

## Revisit when

- The worker supplies package lessons to recipient runs (then record their use per run).
- Packages travel between independently operated environments (add signatures).
- Assessors need help choosing representative held-out work, or an automated evaluation
  harness exists that people can rely on.
- Organization changes need to carry skills between agents (`inherited`).

## Amendment (2026-12-01, QA2 review)

An independent AI review (QA2, at `133dc5f`) found that several promises above were not
enforced. Its tests (`services/core-api/test/integration/api/qa2_capability_transfer_test.rb`,
`qa2_agent_skill_test.rb`) failed on `133dc5f`; they pass now and are named after the
behaviour (the "DEFECT" marker was removed, assertions unchanged). "Not independently
reviewed" above is superseded: QA2 is an AI review; no person has reviewed the design.

| Finding | Fix | Problem code | Tests |
| --- | --- | --- | --- |
| C2 (High): a person who can only view the source company re-labelled its company-scoped package as foreign, re-signed the unkeyed digest and imported it as `portable` into a company they manage | A document naming another environment is refused when this enterprise already holds evidence of its content: a package exported here with the same `package_id`; a lesson whose `source_digest` is a lesson version digest recorded here, whose `content_digest` is carried by a package exported here or equals the content of a version of a lesson with the same key recorded here; or provenance records of this enterprise (source skill, assessments, assessment cases, evidence digests). Such content is internal: it can only be imported as the stored package (`package_record_id`), under same-enterprise authority and scope. Checked after `scope.not_portable`. | `package.origin_mismatch` | QA2-C2; `capability_transfers_api_test.rb` "a document re-labelled as foreign is refused …" |
| C1 (High): quarantine stamped only the transfer it was called on, so a sibling transfer of the same package into the same company was still recognized | The gate's quarantine fact is `Transfer.quarantined_for?` for the recipient company and the package identity, not the skill's own transfer row | `assessment.transfer_quarantined` | QA2-C1; "quarantine follows the package identity …" |
| C3 (Medium): quarantine matched the document digest only, so a cosmetic change re-signed by the importer re-imported the same package | Package identity (`Package.same_identity`) is the digest, the `package_id` or any shared lesson `content_digest`; applied at import and in the assessment gate. A package of another skill that carries a quarantined lesson is blocked in that company too (deliberately conservative) | `package.quarantined`, `assessment.transfer_quarantined` | QA2-C3; "quarantine follows the package identity …" |
| S1 (High): the case that verified a skill before a regression re-verified it after the regression suspended it | A Work Order that was a case of any earlier assessment of any record of this agent and skill key is not a held-out case | `assessment.case_previously_assessed` | QA2-S1; `capability_gates_test.rb` |
| S2 (Medium): after revoke and re-open, the agent's earlier practice for the same key passed as held-out work | Practice is never held-out evidence: every Academy practice Work Order whose learner is the agent (any skill), and the practice and evidence of every record of this agent and skill key (revoked ones included), are refused | `assessment.case_is_practice_evidence` | QA2-S2; `capability_gates_test.rb` |
| S3 (Low, spec decided): work the recipient finished before the import recognized the transfer | **Rule:** a transfer is recognized only from work the recipient authored after the import. For a skill with origin `transfer`, each case needs a completed run of the agent that is an execution of an episode it authored and started at or after the transfer's creation, and the Work Order's first decision (transition to accepted, delivered, rejected or failed) at or after it. Runs record `started_at` in whole seconds, so the comparison is at second precision (a run started in the same second as the import counts) | `assessment.case_before_transfer` | QA2-S3; `capability_gates_test.rb` |
| S4 (Low): a withheld profile version still returned `reason` ("<skill key>: <from> → <to>") of the invisible company's skill | `reason` is `null` when the snapshot is withheld, and also when the previous version's snapshot names a company the caller cannot see (a revocation's reason names a skill no longer in its own snapshot). OpenAPI `reason` is nullable; manager-web shows "reason withheld (another company)" | — | QA2-S4; `agent_capabilities_api_test.rb` "… withholds its reason, also after the skill is revoked"; manager-web `agents.test.tsx` |
| C4, C7, C8 (Medium/Low): camelCase or prefixed member names (`customerName`, `phoneNumber`, `contact_email`), an e-mail address used as a member name, and a percent-encoded e-mail address passed the screen | `ContentScreen` (shared by export and import) splits member names into words on case boundaries and non-alphanumerics and matches words and phrases (customer…, patient…, email/e-mail, phone, ssn, social security, date of birth/dob, passport, iban, card number, first/last/full name, `address` unless technically qualified, `client` only with a personal attribute such as `client_name`). E-mail addresses are matched in values and member names after percent-, HTML-entity (`&#64;`, `&#x40;`, `&commat;`) and NFKC decoding (up to three nested encodings); a member name containing an address is reported without echoing it | `export.private_data`, `package.private_data` | QA2-C4, C7, C8; `content_screen_test.rb` |
| Observation: concurrent duplicate opens or imports hit a unique index | Through the API this was already a 422 (`duplicate-record`, `BaseController`; checked with a stubbed request), not a 500, but it returned the database message (index name and key values) and the import rake task would have crashed. `SkillManager.open_from_practice!` and `Transfers.import!` now convert `ActiveRecord::RecordNotUnique` into a refusal; nothing is recorded | `skill.already_held`, `import.conflict` | `agent_capabilities_api_test.rb` "a concurrent open …", `capability_transfers_api_test.rb` "a concurrent import …" (the race is simulated by stubbing the pre-check) |
| Observation: unbounded held-out case lists | At most 50 keys per assessment; OpenAPI `maxItems: 50` | `assessment.too_many_cases` | "an assessment lists at most 50 held-out cases" |

Decided screen boundaries (tested in `content_screen_test.rb`): `name` or `key` alone,
`username`, `username_policy`, `user_name`, `filename`, `addressing_mode`, `ip_address`,
`ipv4_address`, `address_space`, `http_client`, `client_id`, `mail_server`, `mobile_layout`
and `zip_archive` are admissible. Any member name with the word `email` or `phone`
(e.g. `email_template`) is refused: recall over precision for personal data; the problem
names the JSON pointer, so the exporter can rename the member.

Remaining limits: packages are still unsigned. A forger who rewrites every identifier and
all lesson content has written a new foreign package, which any importer can do anyway; it
carries nothing recorded here and still yields only candidates that the recipient's own
held-out work must verify. The screen remains heuristic and does not detect personal data in
free text other than e-mail addresses. The existing held-out case of the end-to-end transfer
test was created before the import; it was moved after the import, as the S3 rule requires
(the earlier recipient run is kept for the compatibility comparison).

## Amendment: QA3 review fixes (2026-12-01)

An independent AI review (QA3, not a human verification) proved two screen defects, now fixed:

- **Credentials echoed in 422 details (QA3-S1, QA3-S2).** JSON pointers in secret and private-data problems replace a member name that itself looks like a credential with `(redacted member)` (`Aeos::ExperienceInvariants.pointer_segment`), so neither the lesson API, the package import API nor the import rake task repeats it.
- **Invisible characters split addresses (QA3-S3).** `ContentScreen.normalize` removes Unicode format characters (`\p{Cf}`, e.g. zero-width space, word joiner, soft hyphen) after NFKC, before e-mail matching.

QA3-B1 (HTTP planning charged a reservation when authorization failed before the provider call) is fixed with the HTTP planning generalization.
