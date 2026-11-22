<!--
Source: supplied by the project owner in chat on 2026-11-22.
Stored verbatim as the authoritative requirement text for ADR-0012 and for the
provenance of standards STD-GEN-006 and STD-GEN-007. Do not edit; record
interpretations in ADRs instead.
-->

AEOS ARCHITECTURE AMENDMENT v1.3
Continual Experiential Intelligence, Consequence-Aware Learning & Scientific Benchmarking
IMPORTANT: This is an incremental architecture amendment to the existing AEOS Master Implementation Prompt. It is NOT a request to restart, rewrite, or re-bootstrap the project.
You are currently implementing AEOS, approximately at Phase/Milestone 2.
Preserve completed work, existing architectural decisions, tests, project conventions, and implementation progress unless there is a demonstrated technical reason to change them.
Your first responsibility is to inspect the actual repository and identify the current milestone, implementation status, uncommitted changes, and affected components.
Do not assume that a feature exists merely because it is described in an architectural document.
1. NEW CORE RESEARCH AND PRODUCT OBJECTIVE
AEOS must eventually become more capable through accumulated, verified real-world experience.
This requirement goes beyond:

* Static rules.
* Skills libraries.
* Conventional RAG.
* Conversation summarization.
* Storing successful prompts.
* Adding more agents.
* Increasing model context windows.

The primary objective is:
Enable agents to learn from previous decisions, actions, consequences, failures, repairs, and verified outcomes so that future tasks can be solved more accurately, with fewer regressions and lower total resource consumption.
Example:
An agent modifies component A to resolve a problem.
That modification affects component B.
A repair to B introduces an unexpected problem in component C.
A conventional agent may repeatedly fix the latest error.
An experienced agent should eventually learn:

* What caused the original problem?
* Which dependencies were overlooked?
* Why did the first solution fail?
* Which downstream invariants were violated?
* Which approach eventually worked?
* Under what conditions would that approach fail?
* What should have been inspected before modifying A?
* Which regression tests could have detected B and C earlier?
* Can this lesson transfer to another project or technology?

AEOS must learn consequences, not merely remember answers.
2. DISTINGUISH SYSTEM LEARNING FROM MODEL TRAINING
Separate two research targets.
System-level experiential learning
The foundation model remains unchanged, but AEOS improves its problem-solving performance through:

* Structured experience.
* Evidence-based memory.
* Better planning.
* Consequence prediction.
* Selective retrieval.
* Reusable procedures and tools.
* Verified learning.
* Reduced unnecessary exploration.

Model-level continual learning
For models that permit training, verified experiences may later support:

* Supervised fine-tuning.
* Parameter-efficient adaptation.
* Distillation into smaller models.
* Continual learning experiments.

Do not claim that Claude, Codex, Gemini, or another proprietary model has updated its weights because AEOS stored an experience.
The first implementation priority is system-level learning.
3. NEW ARCHITECTURAL SUBSYSTEMS
Extend the existing Intelligence and Context architecture with two logical subsystems.
A. VED — Verified Experience Distillation
Responsibility:
Convert verified work experience into compact, reusable operational knowledge.
Potential outputs include:

* Verified insights.
* Failure patterns.
* Procedural knowledge.
* Regression prevention strategies.
* Reusable test templates.
* Executable utilities.
* Candidate skills.
* Applicable technical principles.

Do not automatically promote every execution summary into trusted knowledge.
B. CEE — Causal Experience Engine
Responsibility:
Understand and evaluate relationships between actions, dependencies, observed consequences, and verified causal hypotheses.
CEE should eventually support:

1. Pre-action impact prediction.
2. Dependency analysis.
3. Consequence observation.
4. Before/after comparison.
5. Regression detection.
6. Causal hypothesis generation.
7. Controlled validation when feasible.
8. Experience graph construction.
9. Selective experience retrieval.
10. Longitudinal evaluation.

These are logical bounded contexts, not instructions to introduce additional microservices.
4. CAUSAL CORRECTNESS REQUIREMENT
Never confuse temporal correlation with established causation.
If a failure occurs after a code modification, record that relationship as an observation.
Do not automatically conclude that the modification caused the failure.
Use explicit evidence levels, such as:

* `observation`
* `hypothesis`
* `supported`
* `refuted`
* `inconclusive`

Stronger claims should require suitable evidence, potentially including:

* Reproduced failures.
* Controlled patch reversal.
* Before/after regression tests.
* Dependency analysis.
* Isolated experiments.
* Comparison with an unchanged baseline.

Not every consequence can be experimentally isolated. Where causality cannot be verified, preserve uncertainty instead of inventing certainty.
5. EXPERIENCE DATA MODEL
Design a versioned `ExperienceEpisode` contract.
The initial schema should be able to represent:

* Episode ID and schema version.
* Enterprise, company, project and Work Order scope.
* Agent and execution identifiers.
* Model and execution backend metadata.
* Repository revision and environment metadata.
* Original problem and requirements.
* Relevant system constraints.
* Pre-action impact predictions.
* Actions performed.
* Observed outcomes.
* Detected regressions and side effects.
* Attempted repairs.
* Final verification results.
* Supporting artifacts and test evidence.
* Candidate lessons.
* Applicability conditions.
* Known limitations.
* Evidence classification.
* Access permissions.
* Retention policy.
* Cost and token usage where measurable.

Experience should not be stored solely as an unstructured conversation summary.
Preserve references to original evidence.
Do not indiscriminately store hidden reasoning, credentials, secrets, sensitive customer data, or proprietary provider internals.
Use appropriate redaction, authorization and data retention controls.
6. EXPERIENCE GRAPH
Design relationships such as:

* `depends_on`
* `modified_by`
* `potentially_affects`
* `observed_after`
* `hypothesized_cause_of`
* `supported_cause_of`
* `violates_invariant`
* `prevented_by_test`
* `resolved_by`
* `contradicts_experience`
* `generalizes_to`

These relationships are examples. Refine the schema according to sound domain modeling.
Use PostgreSQL initially.
Do not add a graph database without demonstrated query requirements or performance evidence.
Ensure the graph can represent chains such as:
Problem A → Action A → Consequence B → Repair B → Consequence C → Final Verified Resolution.
Avoid generating unsupported causal edges from LLM speculation.
7. PRE-ACTION CONSEQUENCE PREDICTION
Before a coding agent performs a meaningful modification, AEOS should eventually support an impact-analysis checkpoint.
The agent may identify:

* Affected modules.
* Related business invariants.
* Database constraints.
* API contracts.
* Security implications.
* Potential downstream failures.
* Existing regression tests.
* Missing tests that should be added.

Record the prediction before applying the modification.
This timestamp/order matters for scientific evaluation.
Do not allow the agent to rewrite its original prediction after seeing the outcome.
Predictions should include uncertainty and evidence references.
This checkpoint should be proportional to the risk and scope of a change.
Do not require an expensive LLM-powered impact analysis for every trivial edit.
8. LEARNING FROM SUCCESS AND FAILURE
Both successful and failed attempts may contain valuable experience.
But an unsuccessful attempt is not automatically a generalizable anti-pattern.
The learning process must consider:

* The context in which the action was attempted.
* Relevant framework and dependency versions.
* Whether the outcome was reproduced.
* Whether an alternative solution was tested.
* Whether the lesson transfers to other environments.
* Whether the information becomes obsolete.

A lesson should have a lifecycle:
`candidate → evaluated → verified → promoted → monitored → deprecated/retired`
Maintain version history and rollback.
Do not overwrite previous experience without preserving provenance.
9. CONTEXT INTELLIGENCE INTEGRATION
Experience retrieval must integrate with the existing Context Intelligence Plane.
An agent should not receive its entire experience history.
Instead, context assembly should select a small number of potentially valuable experiences based on:

* Task similarity.
* Dependency relevance.
* Problem mechanism.
* Framework and environment compatibility.
* Evidence quality.
* Historical usefulness.
* Risk of negative transfer.
* Token cost.
* Security and tenant scope.

Provide a legitimate `skip_experience` option when retrieved memories are unlikely to help.
Use progressive disclosure:

1. Lightweight metadata or distilled insight.
2. Relevant causal relationships and applicability conditions.
3. Detailed evidence when required.
4. Original traces only for deeper investigation.

Preserve the ability to retrieve source evidence.
Evaluate whether retrieving a particular experience improves outcomes rather than assuming relevance implies usefulness.
10. TOKEN EFFICIENCY
The optimization objective is not simply fewer prompt tokens.
Evaluate total cost across:

* Context retrieval.
* Reasoning and inference.
* Tool calls.
* Failed attempts.
* Rework.
* Regression discovery.
* Learning and distillation.
* Validation.
* Storage and maintenance.
* Execution retries.

Prefer cost per independently accepted deliverable, subject to quality and safety constraints.
A learned procedure should eventually reduce repeated exploration where possible.
When a verified operation can be executed as a reliable tool rather than repeatedly reasoned about by an LLM, evaluate that option.
Do not aggressively compress away critical constraints or evidence.
For subscription-based CLI agents, distinguish measured provider telemetry from estimates.
11. SCIENTIFIC BENCHMARKING AS A FIRST-CLASS REQUIREMENT
AEOS should eventually provide an independently usable research benchmark.
Working name:
AEOS-CEB — Consequence & Experience Benchmark
The benchmark should evaluate:

* Standalone problem-solving ability.
* Downstream consequence prediction.
* Regression prevention.
* Long-horizon repository maintenance.
* Learning from previous outcomes.
* Experience transfer to new tasks.
* Negative transfer.
* Total cost and token efficiency.

Separate two evaluation tracks.
Model Capability Track
Use a fixed agent harness, equivalent tools, controlled memory mechanisms, and comparable budgets.
This track measures model capabilities under a controlled scaffold.
Adaptive Agent Track
Allow different agent architectures, memory systems, and execution backends.
This track measures system-level performance, not isolated model intelligence.
Do not present comparisons between Claude Code, Codex CLI, and arbitrary custom frameworks as pure foundation-model rankings.
12. EXPERIMENTAL RIGOR
Prepare for three distinct evaluation questions:
Experiment A — Does experience help?
Compare the same model and harness with and without prior experience on held-out tasks.
Experiment B — Does consequence awareness help?
Compare conventional episodic memory or graph-based experience retrieval against verified consequence-aware learning.
Experiment C — Does the system improve longitudinal efficiency?
Measure accepted-task quality, regression rate, total cost and knowledge transfer across sequences of dependent tasks.
Control for:

* Model versions.
* Tools.
* Execution budgets.
* Task difficulty.
* Repository state.
* Data leakage.
* Evaluation criteria.
* Learning and validation overhead.

Record pre-action predictions before the outcome is known.
Use independent tests where possible.
Avoid training or selecting memories on held-out benchmark answers.
Do not fabricate results, claim improvements without experiments, or assume that learned experience always helps.
Negative or inconclusive findings must remain reportable.
13. INTEGRATE WITH EXISTING ORGANIZATIONAL EVOLUTION
The Organizational Evolution Engine should eventually use verified experience when considering:

* Reusing an existing agent.
* Training an agent.
* Delegating to another department.
* Creating a temporary specialist.
* Establishing a new permanent role.
* Creating or merging departments.

Past experience may help predict the effects of organizational changes, but it must not automatically authorize structural changes.
Maintain the existing approval, anti-duplication and governance requirements.
14. IMPLEMENTATION STRATEGY — DO NOT DERAIL THE CURRENT PHASE
This is especially important.
You are currently in Phase/Milestone 2.
Do not stop all active work to build CEE, VED, or the entire benchmark immediately.
First inspect the repository and determine which parts of the existing phase are already implemented.
Then prepare an impact assessment covering:

1. Existing data models and contracts.
2. Standards and Skills Registry.
3. Context Intelligence integration.
4. Agent execution events.
5. Research Lab.
6. Observability and cost accounting.
7. Security and tenant isolation.
8. Existing implementation milestones.

Classify changes into three categories.
NOW — Minimal foundational changes
Implement only what is necessary to avoid expensive future migrations:

* Architecture Decision Record for experiential intelligence.
* Versioned ExperienceEpisode schema/contract.
* Clear separation of rules, skills, knowledge and experience.
* Evidence and provenance requirements.
* Event contract extensions where necessary.
* Research-grade execution metadata requirements.
* A minimal experience capture mechanism if its dependencies already exist.

If runtime execution is not implemented yet, create testable contracts and fixtures rather than pretending to have real experience events.
NEXT — Alongside actual agent execution
When implementing real coding agents and Work Orders:

* Record actions and outcomes.
* Capture patches and test evidence.
* Store pre-action impact predictions where appropriate.
* Detect regressions.
* Build minimal experience retrieval.
* Track usage and costs.
* Generate candidate lessons.
* Validate candidate lessons against reproducible tasks.

LATER — After real evidence exists
Implement and benchmark:

* Advanced causal analysis.
* Counterfactual experiments.
* Experience graph reasoning.
* Verified experience distillation.
* Transfer across repositories and agent providers.
* Adaptive memory selection.
* Learning economics.
* AEOS-CEB benchmark datasets and leaderboards.
* Model fine-tuning experiments where legally and technically permitted.

Do not introduce empty services, unnecessary tables, or placeholder UI screens simply to represent future features.
15. REQUIRED QUALITY GATES
Every new component must have appropriate tests and documentation.
At minimum, verify:

* Schema validity and migrations.
* Event contract compatibility.
* Referential integrity.
* Cross-tenant isolation.
* Idempotent processing.
* Authorization.
* Evidence provenance.
* Distinction between observed and verified effects.
* Correct attribution of usage costs.
* Preservation of historical episodes.
* Safe handling of sensitive data.

Avoid unbounded AI loops or unverified automatic memory promotion.
16. REQUIRED OUTPUT AND ACTIONS
Proceed in this order:
Step 1 — Repository audit
Inspect the current repository, active milestone and uncommitted work.
Do not reset the repository or discard changes.
Step 2 — Architecture impact assessment
Identify which existing components already support these new requirements, which require small modifications, and which should be deferred.
Step 3 — Update the architecture
Create an ADR for Continual Experiential Intelligence and update relevant architecture documents.
Preserve previous ADRs and decision history.
Step 4 — Implement minimal Phase 2 changes
Integrate the minimum contracts and data structures needed now, without compromising the original Phase 2 acceptance criteria.
Do not rebuild completed features unnecessarily.
Step 5 — Test and review
Run actual relevant checks.
Have an independent reviewer/sub-agent inspect architectural consistency, security and scope creep when available.
Step 6 — Update the roadmap
Add the detailed CEE, VED and AEOS-CEB work to the appropriate future milestones.
Record dependencies and acceptance criteria.
Step 7 — Continue the active milestone
Resume and complete the original Phase 2 objectives.
Do not declare Phase 2 complete merely because this amendment has been documented.
17. REPORT FORMAT
Report to me in Vietnamese:

1. Current repository and milestone status.
2. Which architectural requirements were missing.
3. Changes required immediately.
4. Changes deliberately deferred.
5. Files modified and contracts introduced.
6. Tests executed and their actual results.
7. Risks and compatibility concerns.
8. Remaining Phase 2 tasks.

Do not invent implementation status.
Do not report future work as completed.
Do not ask me to approve ordinary low-risk implementation details when existing project rules provide sufficient guidance.
FINAL PRINCIPLE
AEOS must not merely accumulate more knowledge. It must develop better operational judgment through verified experience.
The long-term objective is to enable an agent to:

* Anticipate the consequences of its actions.
* Learn from successful and unsuccessful decisions.
* Reuse lessons only when applicable.
* Prevent previously encountered failure patterns.
* Preserve old capabilities while learning new ones.
* Solve future problems with higher reliability and lower total resource consumption.
* Provide scientifically defensible evidence of improvement.

Treat this as a durable architectural requirement.
Start by auditing the current Phase 2 implementation, apply the smallest correct changes, and continue building. Do not restart the project.
