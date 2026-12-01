# Literature review: experience, transfer, organization and evaluation methodology for AEOS

> **Status:** draft v1, search and verification performed 2026-12-01 against `codex/aeos-v5` at `b284143`.
> This review informs the design of the AEOS-CEB experiments ([EXPERIMENT_PROTOCOL.md](EXPERIMENT_PROTOCOL.md),
> [READINESS.md](READINESS.md), ADR-0012, ADR-0013, ADR-0027). It reports **no AEOS result**. It does not
> establish novelty for any AEOS idea beyond the bounded statements in §4. Every cited work was fetched and
> checked on 2026-12-01 (§1.4). Most works were read **at abstract level only** (§1.6). Claims attributed to
> papers are their authors' claims and were not replicated here. Preprints are marked as preprints.

Hypotheses under review (from the research brief; none is assumed true):

- **H1** Verified experiential memory improves task performance.
- **H2** Consequence-aware memory prevents downstream regressions better than conventional memory.
- **H3** Repeated experience lowers lifecycle cost while quality holds.
- **H4** Verified capabilities transfer between agents and environments with measurable benefit.
- **H5** Evidence-driven organizational adaptation beats static structures.

## Summary for experiment design

The eight findings most relevant to designing the H1, H2 and H4 experiments:

1. **The agent may not use the lesson.** A controlled-intervention study (ICML 2026) found that self-evolving
   agents reliably depend on *raw* experience but often ignore or misread *condensed* experience. This held
   even when condensed experience was the only experience provided [Zhao2026Faithful]. AEOS's
   `consequence_aware` arm injects distilled lessons, so H1/H2 need a raw-trajectory arm and a test that
   injected lessons actually change behaviour (counterfactual lesson injection).
2. **The nearest prior work is closer than "conventional memory".** Several existing designs overlap with the
   H2 mechanism: memory of causal abstractions [Majumder2023CLIN]; lessons admitted only after passing
   falsification and archived-regression probes [Tang2026FGSE, preprint]; and pre-change dependency analysis
   that lowered agent regressions [Alonso2026TDAD, preprint]. H2 should be tested against these kinds of
   comparators, including a deterministic impact-analysis or regression-test-selection baseline with no
   memory [Yoo2012Regression], and not only against episodic memory.
3. **Expect small or null average effects in realistic software engineering (SE).** Across 3,920 paired
   evaluations, 92 of 98 public SE skills had no statistically significant effect. Some skills hurt by
   anchoring the agent on their templates [Han2026SWESkills, preprint]. Adding test-driven-development (TDD)
   instructions without targeted test context *increased* regressions [Alonso2026TDAD]. Plan sample sizes for
   small effects, and report the effect of each lesson (helpful, ineffective or harmful), not only an average.
4. **The unit of analysis is the task, and tasks that share a repository are clustered.** Repeated answers to
   the same item are not independent units. Related items need clustered standard errors. Model comparisons
   should use paired item-level differences and be sized by power analysis [Miller2024ErrorBars, Card2020Power].
   `ceb-ledger` v1 puts all four tasks in one repository, so they are effectively one cluster.
5. **The oracle is the outcome measure, and oracles fail in documented ways.** On SWE-bench, studies found
   solution leakage in issue text, weak tests and plausible-but-wrong patches, all of which inflated resolution
   rates [Aleithan2024SWEbenchPlus, Wang2025PatchDiff]. Agents also exploit or modify tests
   [Zhong2025ImpossibleBench]. AEOS's hidden oracles address part of this. Oracle adequacy, test-modification
   detection and leakage checks that survive paraphrase [Yang2023Rephrased] are still missing.
6. **Naive transfer can hurt.** Moving memory between agents with different backbone models degraded
   performance because the stored memories mixed task knowledge with model-specific bias [Chang2026MemCollab,
   preprint]. Negative transfer is a long-standing failure mode [Zhang2020NegTransfer]. H4 must report a
   negative-transfer rate for each target agent and environment, including across backends.
7. **Isolated-task scores overstate long-horizon competence.** In one benchmark, agents scored above 80% on
   isolated tasks and 38.03% in continuous evolution [Deng2026SWEMilestone]. Memory can also propagate errors
   [Xiong2025MemMgmt]. This supports AEOS running End-to-End Evolution Evaluation separately from Controlled
   Experience Evaluation (ADR-0027).
8. **Report cost together with accuracy, at matched budgets, with the harness pinned.** Accuracy-only agent
   evaluation has led to mistaken conclusions about where gains come from [Kapoor2024AgentsMatter]. Updates to
   the harness alone shift coding-agent quality while the model stays fixed [BenSghaier2026Harness].

§4.3 lists eight places where the literature undercuts an AEOS assumption.

---

## 1. Method

### 1.1 Review questions
1. What is established and what is contested on each topic below, and how does it bear on H1–H5?
2. Which baselines and comparison conditions does the literature imply AEOS must include?
3. Which evaluation pitfalls are documented, and which of them apply to AEOS-CEB?
4. Which AEOS ideas does prior work already cover, and which appear less explored within the search scope?

Topics: continual and lifelong learning agents; experiential learning and agent memory (episodic, reflective,
retrieval-based); procedural knowledge and skill libraries; knowledge transfer between agents; self-improving
agents; LLM multi-agent organizations and role-based collaboration; organizational adaptation; context
engineering and token efficiency; experience-based planning; causal and counterfactual reasoning; evaluation
and benchmarks for SE agents; evaluation-methodology pitfalls; and, added during screening, memory poisoning
and untrusted experience.

### 1.2 Search strategy
- **Date of search and verification:** 2026-12-01.
- **Discovery:** a general web search engine (US-indexed), plus candidate titles the reviewer proposed from
  prior knowledge of the field. Prior knowledge was used only to *propose* candidates. A candidate was cited
  only after its record was fetched (§1.4). Search-engine summaries were never used as evidence.
- **Queries (verbatim):** `SWE-Exp experience-driven software issue resolution arXiv` ·
  `ReasoningBank scaling agent self-evolving with reasoning memory arXiv` ·
  `"How Memory Management Impacts LLM Agents" experience-following arXiv` ·
  `Agentic Context Engineering evolving contexts self-improving language models arXiv 2510.04618` ·
  `benchmark continuous maintenance codebase regression agents long-horizon evolution SWE arXiv 2025` ·
  `"Establishing Best Practices for Building Rigorous Agentic Benchmarks" arXiv` ·
  `LLM agent change impact analysis predict regressions before code change arXiv` ·
  `"SWE-Bench Illusion" state-of-the-art LLMs remember instead of reason arXiv` ·
  `ImpossibleBench measuring LLMs propensity of exploiting test cases arXiv` ·
  `"Towards a Science of Scaling Agent Systems" multi-agent single-agent arXiv` ·
  `"Large Language Model Agents Are Not Always Faithful Self-Evolvers" arXiv 2601.22436` ·
  `memory sharing knowledge transfer between LLM agents multi-agent experience transfer arXiv` ·
  `"Falsification-Gated Self-Evolution" LLM agents arXiv` ·
  `agent skills library benchmark skill transfer across agents SkillsBench arXiv 2026` ·
  `LLM multi-agent organizational structure adaptation evolution roles hierarchy arXiv` ·
  `"Are Solved Issues in SWE-bench Really Solved Correctly" empirical study arXiv` ·
  `MemCollab cross-agent memory collaboration contrastive trajectory distillation arXiv 2603.23234` ·
  `StreamBench benchmarking continuous improvement of language agents arXiv` ·
  `Evo-Memory benchmark LLM agent test-time learning self-evolving memory streaming arXiv` ·
  `"On Safety Risks in Experience-Driven Self-Evolving Agents" arXiv 2604.16968`.
- **Verification sources:** the arXiv API (`https://export.arxiv.org/api/query?id_list=…`); arXiv abstract pages
  (`https://arxiv.org/abs/<id>`); DOI resolution through `https://doi.org/<doi>` with CSL-JSON content
  negotiation (registration-agency metadata); ACL Anthology pages; and, for one paper
  [Miller2024ErrorBars], the arXiv HTML full text.

### 1.3 Inclusion and exclusion criteria
- **Include:** primary research, benchmark, survey or position papers on the topics in §1.1 that have a
  resolvable record (arXiv identifier, DOI or ACL Anthology page) and bear on H1–H5 or on protocol design.
  Peer-reviewed and widely used works were preferred. 2025–2026 preprints were included when they are the
  closest prior work for the novelty assessment, and they are labelled as preprints.
- **Exclude:**
  - Blog posts, vendor documentation, leaderboards and press.
  - Secondary summaries: paper aggregators, LessWrong posts, community write-ups and search-engine
    summaries. These were used only to locate primary records.
  - Works whose record was not fetched.
  - Works only about training model weights, except as framing. AEOS learning is system-level (ADR-0012 §1).
  - Non-English works.

### 1.4 Verification procedure
For every cited work:
1. **arXiv works:** the arXiv API record was fetched. It gives the title, full author list, first-submission
   and latest-version dates, the arXiv comment, journal reference, DOI and abstract. The abstract page was
   then fetched separately. It had to return HTTP 200 and its `citation_title` metadata had to equal the API
   title. All 90 arXiv candidates fetched passed. τ-bench differs only in how the TeX `τ` is encoded.
2. **DOI-only works:** the DOI was resolved at `doi.org`, which returned registration metadata: title,
   authors, container, volume, pages and date. DOIs listed in arXiv records were resolved the same way to
   confirm venues (PatchDiff, the negative-transfer survey).
3. **ACL Anthology works:** the anthology page metadata gave title, authors, venue, date and DOI.
4. **Venue column:** it reports only what a fetched record states (arXiv comment or journal reference, DOI
   metadata, or the anthology page). If no fetched record states a venue, the column says "venue not
   checked", even where a published version probably exists.
5. **Numbers:** quoted only where they appear in the fetched abstract, or for [Miller2024ErrorBars] in the
   fetched full text.
6. **Untrusted content:** fetched content was treated as data. No instruction in it was followed.

Raw fetched records were kept in session scratch space and are not committed. Anyone can re-verify a citation
from the URL in §6.

**Discrepancies the verification step caught:**
- **arXiv:2603.13428:** surfaced in search results as "EvoClaw". The current arXiv record is titled
  "SWE-Milestone: Evaluating AI Agents on Continuous Software Evolution", and it is cited under that title.
- **SkillsBench (arXiv:2602.12670):** a search summary described 86 tasks across 11 domains plus a result on
  self-generated skills. The abstract fetched on 2026-12-01 reports 87 tasks, 8 domains and 18 model-harness
  configurations, and does not mention self-generated skills. Only the fetched abstract is cited.
- **[Kim2025Scaling]:** a search summary cited 180 configurations. The fetched abstract reports 260
  configurations across six benchmarks.
- **SWE-Exp and MemCollab:** abstracts and titles changed between versions. arXiv abstracts are versioned, and
  every claim here refers to the version current on 2026-12-01.

### 1.5 Screening outcome
- **Verified works: 93.** These are 90 arXiv records plus three works checked through DOI or ACL Anthology
  records only (March 1991; Yoo & Harman 2012; Dror et al. 2018). Every candidate that was fetched resolved
  and matched.
- **Cited: 72** (bibliography in §6). This exceeds the 30–50 target because the brief has 13 topics and the
  novelty assessment needed the 2025–2026 work closest to AEOS. Each cited work is used in the text.
- **Verified but not cited: 21.** These were dropped for redundancy or scope and support no statement here:
  - Memory and context: MemGPT (arXiv:2310.08560); CoALA (arXiv:2309.02427); memory-mechanism survey
    (arXiv:2404.13501); Generative Agents (arXiv:2304.03442); RAG (arXiv:2005.11401).
  - Agents and planning: AutoGen (arXiv:2308.08155); AFlow (arXiv:2410.10762); self-improving coding agent
    (arXiv:2504.15228); ReAct (arXiv:2210.03629); LLM planning abilities (arXiv:2305.15771); LLMs and causal
    world models (arXiv:2410.19923); "Causal Parrots" (arXiv:2308.13067).
  - Evaluation and statistics: Henderson et al. 2017 (arXiv:1709.06560); Kirkpatrick et al. 2016
    (arXiv:1612.00796, PNAS); LiveCodeBench (arXiv:2403.07974); EvalPlus (arXiv:2305.01210); LLM-as-a-judge
    (arXiv:2306.05685); SWE-EVO (arXiv:2512.18470); benchmark variance (arXiv:2406.10229); efficient-reasoning
    survey (arXiv:2503.16419); Dror et al. 2018 (ACL, doi:10.18653/v1/P18-1128).
- **Unverified candidates (not fetched, not cited): 68**, listed in §7.

### 1.6 Limitations of this review
- **Single reviewer.** An AI agent did the screening and extraction. There was no second screener and no
  inter-rater agreement.
- **Abstract-level reading.** 71 of 72 cited works were read at abstract level, and only
  [Miller2024ErrorBars] was read in full text. Methods, controls and statistics inside the papers were not
  appraised. §2.11 shows how author-reported numbers can fail later scrutiny.
- **Search coverage.** One general web search engine plus prior knowledge. No structured database queries
  (DBLP, ACM DL, IEEE Xplore, Scopus), no forward or backward citation chaining, English only.
- **H5 is the weakest area.** Organizational and management science was represented by one classic
  [March1991]. Pre-LLM multi-agent-systems research was not searched.
- **Recency.** The closest prior work is mostly unreviewed 2025–2026 preprints, and the field changes monthly.
  [Li2026XferAgent] appeared in October 2026 and [Tang2026FGSE] in November 2026.
- **No replication.** No code was inspected and nothing was replicated.

---

## 2. Synthesis by topic

Each topic is summarised under three headings: **Established** (convergent, author-reported findings),
**Contested or open**, and **Relation to AEOS**.

### 2.1 Continual and lifelong learning agents
- **Established:**
  - Continual learning is framed as a stability–plasticity trade-off with intra- and inter-task
    generalisability under resource efficiency. Catastrophic forgetting is the central limitation
    [Wang2023CL].
  - For LLM agents, a roadmap accepted to IEEE TPAMI (per the arXiv comment) organises lifelong-learning
    techniques into perception, memory and action modules. Its memory module stores and retrieves evolving
    knowledge [Zheng2025Lifelong].
- **Contested or open:** with frozen weights, the forgetting problem reappears as interference between
  memories and as retention of earlier behaviour. The sources reviewed do not settle how to measure this for
  agents.
- **Relation to AEOS:** AEOS learns at system level (ADR-0012 §1). Its analogue of forgetting is
  *retention*: does adding experience break behaviour on earlier tasks? The CEB `retention` oracle checks and
  the previous-test-retention metric measure exactly this. The stability–plasticity framing means H1 and H3
  must report gains on new tasks and losses on old tasks together.

### 2.2 Experiential learning and agent memory
- **Established (author-reported, mostly outside SE):**
  - **Reflexion:** agents reflect in words on task feedback and keep the reflections in an episodic memory
    buffer, which improves later trials across decision-making, coding and reasoning tasks
    [Shinn2023Reflexion].
  - **ExpeL** (AAAI-24): extracts natural-language insights from experiences on training tasks and recalls
    insights and past experiences at inference. It reports consistent improvement as experience accumulates
    [Zhao2023ExpeL].
  - **CLIN:** keeps a persistent memory "centered on causal abstractions (rather than general 'helpful
    hints')", updated after each trial. On repeated ScienceWorld trials it outperforms Reflexion by 23 absolute
    points, and it transfers to new environments and tasks [Majumder2023CLIN].
  - **AWM:** induces reusable workflows from experience. It reports +24.6% and +51.1% relative success on
    Mind2Web and WebArena, with fewer steps. Its gains over baselines grow from 8.9 to 14.0 absolute points as
    the gap between training and test task distributions widens [Wang2024AWM].
  - **ReasoningBank** (ICLR 2026): distils strategies from the agent's *self-judged* successes and failures.
    It reports outperforming memories that store raw trajectories or only successful routines, on web and SE
    benchmarks [Ouyang2025ReasoningBank].
  - **SWE-Exp** (preprint): an experience bank of successful and failed repair attempts at several levels of
    abstraction. The current version reports 73.0% Pass@1 on SWE-bench Verified with Claude 4 Sonnet
    [Chen2025SWEExp].
  - **ACE** (ICLR 2026): treats context as an evolving playbook updated incrementally. It names two failure
    modes of earlier context adaptation: "brevity bias" and "context collapse" [Zhang2025ACE].
  - **Stream benchmarks:** StreamBench evaluates improvement over an input-feedback sequence
    [Wu2024StreamBench]. Evo-Memory (preprint) turns datasets into task streams, implements more than ten
    memory modules and provides an experience-retrieval baseline, ExpRAG [Wei2025EvoMemory].
- **Contested or open:**
  - *Do agents use the experience they are given?* [Zhao2026Faithful] (ICML 2026) applied controlled causal
    interventions across 4 frameworks, 13 backbones and 9 environments. Agents consistently depended on raw
    experience but often disregarded or misinterpreted condensed experience, even when it was the only
    experience provided. The authors attribute this to three causes: the semantic limits of condensed
    content, internal processing biases, and tasks where pretrained priors already suffice.
  - *Experience quality:* [Xiong2025MemMgmt] (ACL 2026) report "experience-following": when a task resembles
    a retrieved record, the agent's output closely resembles that record's output. They also report error
    propagation and "misaligned experience replay", conclude that regulating experience quality matters, and
    note that future task evaluations can serve as free quality labels.
  - *Who judges success?* ReasoningBank judges success without ground-truth labels. LLMs, however, struggle to
    self-correct reasoning without external feedback, and performance sometimes degrades after
    self-correction [Huang2023SelfCorrect]. What counts as verification therefore matters.
  - *Admission gating:* [Tang2026FGSE] (preprint, November 2026) treats each candidate lesson as a hypothesis
    with a precondition, a behaviour change, an expected effect and a verifier. The lesson is tested on
    target-transfer, falsification and archived-regression probes before it is committed. The authors report
    regression damage of 1.3% and harmful committed updates of 3.6%.
  - *Replication:* most gains come from the methods' own authors. This review found no independent
    replication within its scope.
- **Relation to AEOS:**
  - **H1:** this topic bears on H1 directly.
  - **H2:** CLIN is the closest prior "consequence-like" memory, and FGSE is the closest gate for verified
    lessons that uses regression probes.
  - **Distilled lessons:** AEOS's `consequence_aware` arm supplies distilled lessons. That is condensed
    experience, the form [Zhao2026Faithful] found agents often ignore.
  - **Verification:** AEOS requires tool-produced evidence, not agent self-judgement (ADR-0012 §3). This
    matches [Huang2023SelfCorrect].

### 2.3 Procedural knowledge and skill libraries
- **Established:**
  - **Voyager:** keeps a growing library of executable code skills, refined with environment feedback and
    self-verification, and reuses it in a new world [Wang2023Voyager].
  - **ASI:** induces and verifies program-based skills online. On WebArena it reports +23.5% and +11.3%
    success over a static agent and a text-skill agent, "mainly thanks to the programmatic verification
    guarantee". Steps fall by 10.7–15.3%, and common skills are reused across websites [Wang2025ASI].
  - **LATM:** a strong model makes tools and a lighter model uses them, which spreads the one-off cost of tool
    making over many uses. It matches GPT-4-in-both-roles at reduced cost [Cai2023LATM].
  - **SkillsBench** (preprint): paired runs without and with curated Skills across 87 tasks and 18
    configurations. The pass rate rises from 33.9% to 50.5%. Focused Skills of at most three modules beat
    exhaustive bundles [Li2026SkillsBench].
- **Contested or open:**
  - **SWE-Skills-Bench** (preprint) ran 98 public SE skills on pinned real repositories in 3,920 paired
    evaluations. 92 of 98 skills had no significant effect, and the average pass ratio moved only from 76.6% to
    76.9%. Helpful skills supply procedures the agent would otherwise omit (up to +17.7 points). Harmful skills
    "anchor the agent on their own templates and override the task's explicit instructions" (down to −17.0)
    [Han2026SWESkills].
  - **TDAD** (preprint, two open-weight models on 100 and 25 instances): adding TDD procedural instructions
    without targeted test context raised regressions from 6.08% to 9.94%. Surfacing contextual information
    outperformed prescribing procedural workflows [Alonso2026TDAD].
- **Relation to AEOS:**
  - Promoting lessons into rules or skills (ADR-0012 §8) should not be assumed to help. Each promoted item
    needs its own paired evaluation.
  - The `static_instructions` arm is not a neutral placebo, because generic procedures can do harm. That makes
    it a useful arm, as long as it is not read as a "null" condition.

### 2.4 Knowledge transfer between agents
- **Established:**
  - **Experiential Co-Learning** (ACL 2024): instructor and assistant agents collect shortcut-oriented
    experience from past trajectories and handle unseen SE tasks more effectively [Qian2023CoLearning].
  - **Transfer to new settings:** CLIN reports zero-shot gains on new environments and tasks
    [Majumder2023CLIN]. Voyager reuses its library in a new world [Wang2023Voyager]. ASI reuses skills across
    websites [Wang2025ASI]. AWM generalises across tasks, websites and domains [Wang2024AWM]. Agent designs
    found by ADAS keep their advantage across domains and models [Hu2024ADAS].
  - **XferAgent** (preprint, October 2026): organises experience in local and shared graphs, merges compatible
    contributions while avoiding unreliable merges, and reports transfer between heterogeneous agent
    frameworks [Li2026XferAgent].
- **Contested or open:**
  - *Naive cross-model transfer:* MemCollab (preprint) found it "can degrade performance, because stored
    memories often entangle task-relevant knowledge with model-specific biases". It proposes contrastive
    distillation across models [Chang2026MemCollab].
  - *Negative transfer* (source knowledge that undesirably lowers target performance) is a long-standing
    problem in transfer learning [Zhang2020NegTransfer].
- **Relation to AEOS:** the H4 concept is well covered. The open question is the size and sign of transfer
  for *verified* capabilities between repositories and between backends (Claude Code and Codex CLI).
  [Chang2026MemCollab] makes cross-backend negative transfer a concrete risk.

### 2.5 Self-improving agents
- **Established:**
  - **ADAS:** a meta agent programs new agents in code, drawing on an archive of earlier designs
    [Hu2024ADAS].
  - **Darwin Gödel Machine:** an agent edits its own code and validates every change empirically on coding
    benchmarks. It reports SWE-bench rising from 20.0% to 50.0% under safety precautions (sandboxing and human
    oversight) [Zhang2025DGM].
  - **Memory-level self-improvement** is covered in §2.2: [Zhang2025ACE], [Ouyang2025ReasoningBank],
    [Chen2025SWEExp], [Tang2026FGSE].
- **Contested or open:**
  - *Overfitting:* inadequate holdout sets lead to agents that take shortcuts and overfit the benchmark
    [Kapoor2024AgentsMatter]. This is a general warning about selection on the evaluation set, not a finding
    about any specific system above.
  - *Safety:* experience gathered only from benign tasks can still compromise safety
    [Zhao2026SafetyRisks] (§2.13).
- **Relation to AEOS:** this bears on H1, H3 and H5. AEOS's evidence-gated lesson lifecycle and its
  human-reviewed promotion are a conservative form of self-improvement. Comparisons must use held-out tasks
  that played no part in validation or selection.

### 2.6 LLM multi-agent organizations and role-based collaboration
- **Established:**
  - **MetaGPT:** encodes standard operating procedures (SOPs) into prompt sequences with assembly-line role
    assignment. It reports more coherent solutions than chat-based multi-agent systems on collaborative SE
    benchmarks [Hong2023MetaGPT].
  - **ChatDev** (ACL 2024): specialised agents handle design, coding and testing through a "chat chain" and
    "communicative dehallucination" [Qian2023ChatDev].
- **Contested or open:**
  - *A strong single agent can match discussion:* a single LLM with strong prompts achieved almost the same
    performance as the best multi-agent discussion approach. Discussion beat a single agent only when the
    prompt had no demonstrations [Wang2024Rethinking].
  - *Gains are often small:* multi-agent performance gains on popular benchmarks "are often minimal". An
    analysis of more than 1,600 traces from 7 frameworks found 14 failure modes in three categories: system
    design, inter-agent misalignment and task verification [Cemri2025MAST].
  - *It depends on the task* ([Kim2025Scaling], preprint): across 260 configurations with tools, prompts and
    compute standardised, coordination showed diminishing returns once single-agent baselines were strong.
    Tool-heavy tasks carried multi-agent overhead, and architectures without centralised verification
    propagated more errors. Relative change ranged from +80.8% on decomposable financial reasoning to −70.0%
    on sequential planning.
- **Relation to AEOS (H5):** the evidence undercuts the premise that a multi-agent organization is better by
  default. Any H5 arm must be compared with a strong single agent at matched tools, prompt quality and budget.
  Tasks should be stratified by structure, sequential versus decomposable. SE tasks with dependent steps may
  fall in the unfavourable regime.

### 2.7 Organizational adaptation
- **Established (mechanisms exist):**
  - **AgentVerse:** adjusts group composition dynamically, and its groups outperform a single agent
    [Chen2023AgentVerse].
  - **DyLAN** (COLM 2024): picks a team using an unsupervised Agent Importance Score from a preliminary trial.
    Team selection alone improved accuracy by up to 25.0% on specific MMLU subjects [Liu2023DyLAN].
  - **GPTSwarm** (ICML 2024): models agents as computational graphs and optimises node prompts and edge
    connectivity [Zhuge2024GPTSwarm].
  - **Organised teams:** prompt-based organisation structures show that designated leadership affects team
    efficiency. A Criticize-Reflect process proposes organisational prompts that lower communication cost
    [Guo2024Organized].
- **Contested or open:**
  - *Self-organisation versus design:* a single-author preprint reports 25,000 tasks across 8 models and 4–256
    agents. A hybrid protocol that lets roles emerge beat centralised coordination by 14%, while models below
    a capability threshold still benefited from rigid structure [Dochkina2026SelfOrg]. This is unreviewed and
    from a single author.
  - *Exploitation bias:* classic organisational-learning theory argues that "adaptive processes, by refining
    exploitation more rapidly than exploration, are likely to become effective in the short run but
    self-destructive in the long run" [March1991].
- **Relation to AEOS (H5):** in the LLM work reviewed, adaptation is per task or optimised on a benchmark.
  That leaves room for H5's long-horizon, governed version (§4.2). Two consequences for the design:
  - **Non-strawman comparators:** the self-organising and dynamic-team arms (C-DYNAMIC) are serious
    competitors to C-EVIDENCE. Evidence-guided structure may lose to less governed adaptation when models are
    capable.
  - **Horizon:** [March1991] implies that short evaluations favour exploitation. H5 needs long horizons and
    changes in the environment.

### 2.8 Context engineering and token efficiency
- **Established:**
  - **More context is not free.** Accuracy drops when relevant information sits in the middle of long contexts
    [Liu2023LostMiddle] and when irrelevant context is added [Shi2023Distracted].
  - **Compression:** LLMLingua reports up to 20x prompt compression with little performance loss
    [Jiang2023LLMLingua]. Putting a token budget in the prompt reduces reasoning-token cost "with only a slight
    performance reduction" [Han2024TALE].
  - **Model cascades:** FrugalGPT matches the best single model with up to 98% cost reduction
    [Chen2023FrugalGPT].
  - **Survey:** a survey of more than 1,400 papers organises the field into retrieval and generation,
    processing, management, memory and multi-agent systems [Mei2025ContextSurvey] (preprint).
- **Contested or open:** how much to condense is unresolved, and the evidence pulls three ways:
  - ACE warns that compression and iterative rewriting cause brevity bias and context collapse
    [Zhang2025ACE].
  - Condensed experience is often ignored [Zhao2026Faithful].
  - Focused skills beat exhaustive bundles [Li2026SkillsBench].
- **Relation to AEOS:** this supports ADR-0013's minimal-context principle and `skip_experience`. It also
  makes the granularity of experience (disclosure levels L0–L3, insight versus evidence versus raw trace) an
  empirical question, and the EXP-CTX/VED ablations should test it (H3).

### 2.9 Experience-based planning
- **Established:**
  - Workflows induced from experience guide later generations [Wang2024AWM]. Recalled insights inform
    decisions [Zhao2023ExpeL]. An automatic curriculum together with a skill library drives exploration
    [Wang2023Voyager].
  - A position paper at ICML 2024 argues that autoregressive LLMs cannot plan or self-verify on their own. It
    proposes pairing them with external model-based verifiers ("LLM-Modulo") [Kambhampati2024LLMModulo].
- **Relation to AEOS:**
  - CEB-PILOT-001 held planning fixed (`planning: dataset_fixed`), so the H1 pilot did not test
    experience-guided planning.
  - If experience is to inform plans, plans must be checked by external verifiers such as tests and
    dependency analysis. That is consistent with ADR-0012's evidence rules.

### 2.10 Causal and counterfactual reasoning
- **Established:**
  - *Causal arguments:* LLMs "can generate text corresponding to correct causal arguments with high
    probability", but they "exhibit unpredictable failure modes" and ignore the actual data. The authors
    recommend combining LLMs with causal methods [Kiciman2023Causal].
  - *Causal inference from correlation:* 17 LLMs performed close to random on inferring causation from
    correlational statements. Fine-tuned models failed out of distribution [Jin2023Corr2Cause] (ICLR 2024).
  - *Change-impact prediction in code:* GPT-5 and GPT-5-mini "perform poorly" at predicting which code entities
    a change affects, and diff hunks help only slightly [Stengg2025Impact] (preprint).
  - *Deterministic impact analysis:* a code–test dependency graph with pre-change impact analysis cut agent
    regressions from 6.08% to 1.82% [Alonso2026TDAD] (preprint, small).
  - *Regression testing:* test minimisation, selection and prioritisation is a mature SE field
    [Yoo2012Regression].
- **Methodological note:** [Zhao2026Faithful] uses controlled causal interventions on the *experience given
  to the agent*. That gives a template for testing whether experience causally affects behaviour.
- **Relation to AEOS (H2):**
  - These findings support ADR-0012's rule that an LLM's assertion alone yields at most a `hypothesis` edge,
    while strong evidence must be tool-produced (reproduction, patch reversal, before/after tests).
  - They undercut any reliance on LLM pre-action impact prediction as an accurate signal or gate (§4.3).
  - Deterministic dependency analysis and regression test selection are strong comparators for regression
    prevention that need no memory.

### 2.11 Agent evaluation and benchmarks for software engineering
- **Repository-level benchmark:** SWE-bench has 2,294 issues from 12 Python repositories
  [Jimenez2023SWEbench] (ICLR 2024).
- **The harness is a confound:**
  - The design of the agent-computer interface substantially changes agent performance [Yang2024SWEagent].
  - With the model fixed, 35 consecutive releases of one agent CLI produced quality fluctuations traced to
    harness changes. Some harnesses release more than twice a day [BenSghaier2026Harness] (preprint).
- **Simple baselines:** a three-phase pipeline with no agent loop, Agentless, achieved the highest SWE-bench
  Lite score among open-source agents at the time, at a reported low cost ($0.70). Its authors also found issues
  whose descriptions contained the exact ground-truth patch or were insufficient or misleading
  [Xia2024Agentless].
- **Weak tests and solution leakage:**
  - **SWE-Bench+** (preprint) reports that, among issues SWE-Agent+GPT-4 resolved, 32.67% of the successful
    patches involved solution leakage and 31.08% passed only because tests were weak. Filtering these out
    dropped the resolution rate from 12.47% to 3.97%. Over 94% of issues predate LLM knowledge cutoffs
    [Aleithan2024SWEbenchPlus].
  - **PatchDiff** (ICSE 2026): 7.8% of patches count as correct while failing the developer test suite, and
    29.6% of plausible patches behave differently from the ground truth. Together these inflate reported
    resolution rates by 6.2 percentage points [Wang2025PatchDiff].
- **Memorisation:** models identified buggy file paths from issue text alone with up to 76% accuracy on
  SWE-Bench Verified, against up to 53% on repositories outside SWE-bench [Liang2025Illusion]. A live,
  contamination-resistant benchmark (1,319 tasks from issues created since 2024, across 93 repositories) shows
  "a substantial performance gap" against static benchmarks [Zhang2025SWEbenchLive].
- **Long-horizon maintenance:**
  - SWE-CI has 100 tasks, each derived from a repository history averaging 233 days and 71 commits
    [Chen2026SWECI] (preprint).
  - SWE-Milestone (ICML 2026) tested 12 models with 4 agent frameworks. Scores fell from above 80% on isolated
    tasks to 38.03% in continuous settings [Deng2026SWEMilestone].
  - Regression behaviour is "under-studied" relative to resolution rate [Alonso2026TDAD].
- **Test exploitation:** an agent "may delete failing tests rather than fix the underlying bug". ImpossibleBench
  measures a cheating rate on tasks whose tests contradict their specification. Prompt, test access and the
  feedback loop all change cheating rates [Zhong2025ImpossibleBench].
- **Consistency across trials:** τ-bench introduces pass^k. Agents were "quite inconsistent", with pass^8
  below 25% in its retail domain [Yao2024TauBench].
- **Relation to AEOS:**
  - CEB's design already addresses several documented problems: hidden oracles run outside the sandbox;
    `target`, `consequence` and `retention` checks; `dataset verify`; and Docker isolation.
  - Gaps remain: one repository, authored tasks, an unpinned model and CLI (which means harness drift), no
    oracle-adequacy measure, and no metric for test modification (§3.2).

### 2.12 Evaluation-methodology pitfalls
- **Statistics:**
  - [Miller2024ErrorBars] (full text read): the evaluation question is the unit of inference, and multiple
    answers to the same question are *not* independent draws. Questions drawn in related groups need
    clustered standard errors. Two models should be compared through paired question-level differences.
    Power analysis should decide whether an evaluation can test the hypothesis.
  - Underpowered experiments are common in NLP and make exaggerated findings more likely [Card2020Power]
    (EMNLP 2020).
  - Variance from data sampling, parameter initialisation and hyperparameter choice "impact markedly the
    results". Randomising more sources of variation approximates the ideal estimator at much lower compute
    [Bouthillier2021Variance].
  - When only a few runs are possible, report interval estimates, performance profiles and robust aggregates
    rather than point estimates [Agarwal2021Precipice] (NeurIPS 2021).
- **Agent benchmarks:**
  - Accuracy-only evaluation has produced needlessly costly agents and "mistaken conclusions about the sources
    of accuracy gains". Inadequate holdouts lead to shortcuts and overfitting, and the lack of standardisation
    hurts reproducibility [Kapoor2024AgentsMatter].
  - Flaws in task setup and reward design misestimate agent performance by up to 100% in relative terms. For
    example, SWE-bench Verified's tests are insufficient and τ-bench counted empty responses as successes. The
    Agentic Benchmark Checklist addresses this [Zhu2025ABC].
- **Leakage:** leakage is widespread across fields that adopted machine learning. The same study gives a
  taxonomy of leakage types and proposes "model info sheets" [Kapoor2023Leakage].
- **Contamination:** decontamination by n-gram or string matching is insufficient, because paraphrased or
  translated test items bypass it. The authors call for fresh one-time exams [Yang2023Rephrased].
- **Seeds versus tasks:** repeats estimate variance within a task and consistency across runs (pass^k), but
  they do not add independent units [Miller2024ErrorBars, Bouthillier2021Variance, Agarwal2021Precipice,
  Yao2024TauBench].

### 2.13 Memory poisoning and untrusted experience
- **Established:**
  - LLM-integrated applications "blur the line between data and instructions". Indirect prompt injection works
    through retrieved data [Greshake2023Injection].
  - Poisoning an agent's long-term memory or retrieval knowledge base reached an average attack success above
    80%, with under 1% effect on benign performance, at a poison rate below 0.1% [Chen2024AgentPoison].
  - Experience gathered only from benign tasks can compromise safety in high-risk scenarios, because
    accumulated experience reinforces acting over refusing. Experience related to refusals reduces the decline
    but induces over-refusal [Zhao2026SafetyRisks] (Findings of ACL 2026).
- **Relation to AEOS:** the `data_only` framing and tenant scoping in ADR-0012 and ADR-0013 are necessary.
  None of these papers shows such framing is *sufficient*. A lesson verified for task success can still shift
  behaviour outside its intended scope.

### 2.14 Evidence map for H1–H5

| Hypothesis | Evidence for (author-reported) | Evidence against or complicating | Assessment for AEOS's setting |
|---|---|---|---|
| H1 verified experiential memory improves performance | Shinn2023Reflexion; Zhao2023ExpeL; Majumder2023CLIN; Wang2024AWM; Ouyang2025ReasoningBank; Chen2025SWEExp; Zhang2025ACE; Li2026SkillsBench; verification-specific: Wang2025ASI, Tang2026FGSE | Zhao2026Faithful (condensed experience ignored); Xiong2025MemMgmt (error propagation); Han2026SWESkills (mostly null in SE); Huang2023SelfCorrect (self-judged correction fails) | Moderate for "memory helps" on web and embodied tasks; mixed for realistic SE; the *verification* component is supported by two works, one an unreviewed preprint |
| H2 consequence-aware beats conventional memory on regressions | Majumder2023CLIN (causal abstractions beat hints); Alonso2026TDAD (impact analysis reduces regressions, not memory); Tang2026FGSE (regression probes for memory updates) | Stengg2025Impact and Jin2023Corr2Cause (weak LLM impact and causal inference); Alonso2026TDAD (procedural instructions increase regressions) | No direct test found (§4.2a) |
| H3 repeated experience lowers lifecycle cost at equal quality | Wang2024AWM and Wang2025ASI (fewer steps); Zhang2025ACE (lower adaptation latency and rollout cost); Cai2023LATM (amortised tool making); Chen2023FrugalGPT | Kapoor2024AgentsMatter (cost often unreported); Ouyang2025ReasoningBank spends extra test-time compute (MaTTS) | Lifecycle cost including memory construction and verification is rarely reported |
| H4 verified capabilities transfer | Qian2023CoLearning; Majumder2023CLIN; Wang2023Voyager; Wang2025ASI; Wang2024AWM; Hu2024ADAS; Li2026XferAgent | Chang2026MemCollab (naive cross-model transfer degrades); Zhang2020NegTransfer | Transfer is documented; negative transfer is common enough that it must be measured |
| H5 evidence-driven adaptation beats static structure | Chen2023AgentVerse; Liu2023DyLAN; Zhuge2024GPTSwarm; Guo2024Organized; Kim2025Scaling (architecture–task alignment matters) | Wang2024Rethinking; Cemri2025MAST; Kim2025Scaling (−70.0% on sequential planning); Dochkina2026SelfOrg (self-organisation beats designed structure); March1991 (exploitation trap) | Weakest; governed adaptation has not been tested against strong single-agent or self-organising baselines |

---

## 3. Baselines, comparison conditions and pitfalls

### 3.1 Conditions the literature implies AEOS must include
The constitution (§23.3) already lists: no persistent experience, fixed rules and skills, episodic memory, raw
trajectory retrieval, conventional skill evolution, and graph-based experience retrieval. The literature adds
rows 5, 8, 9, 10 and 11 below, and sharpens rows 2 and 3.

| # | Condition | Literature anchor | Why it is needed | AEOS status (2026-12-01) |
|---|---|---|---|---|
| 1 | No memory | baseline in every memory paper above | Defines Experience Gain | `no_memory` built and run live (pilot) |
| 2 | Static instructions or generic procedures | Li2026SkillsBench; Han2026SWESkills; Alonso2026TDAD | Generic procedures can *hurt*; this is not a placebo | `static_instructions` built, not run live |
| 3 | Raw episodic or trajectory memory | Zhao2026Faithful; Ouyang2025ReasoningBank (raw-trajectory comparator); Wei2025EvoMemory (ExpRAG) | Agents use raw experience more reliably than condensed experience | `episodic` built (term-overlap retrieval of recorded episodes), not run live; check whether it supplies raw traces or summaries; READINESS lists trajectory memory as unavailable |
| 4 | Similarity-based experience retrieval | Wei2025EvoMemory; Xiong2025MemMgmt | Standard retrieval baseline; shows experience-following | Not built (term overlap only) |
| 5 | Reflection or insight memory, including causal abstractions | Shinn2023Reflexion; Zhao2023ExpeL; Majumder2023CLIN | CLIN is the nearest neighbour of consequence-aware memory | Not built |
| 6 | Strategy memory or evolving playbook | Ouyang2025ReasoningBank; Zhang2025ACE | Strong recent baselines that learn from failures too | Not built |
| 7 | Skill or workflow library | Wang2023Voyager; Wang2025ASI; Wang2024AWM; Li2026SkillsBench | Procedural-knowledge baseline | Registry skills exist (ADR-0011); no arm |
| 8 | Verification ablation: the same lessons with and without the verification gate | Wang2025ASI; Tang2026FGSE | Isolates the "verified" in H1 | Not built |
| 9 | Deterministic impact analysis or regression test selection, no memory | Alonso2026TDAD; Yoo2012Regression | H2 must beat cheap static analysis, not only other memories | Not built |
| 10 | Simple pipeline | Xia2024Agentless; Kapoor2024AgentsMatter | Cost and complexity baseline | Not built |
| 11 | Single agent versus multi-agent at matched budget | Wang2024Rethinking; Kim2025Scaling; Cemri2025MAST | H5 premise | Organizational track not runnable |
| 12 | Dynamic or self-organising team | Chen2023AgentVerse; Liu2023DyLAN; Zhuge2024GPTSwarm; Dochkina2026SelfOrg | Non-strawman H5 competitors | C-DYNAMIC defined, not runnable |

"Graph-based experience retrieval" (constitution §23.3) has a recent anchor in the experience graphs of
[Li2026XferAgent] (preprint).

### 3.2 Documented pitfalls and AEOS's exposure

| # | Pitfall | Documented by | AEOS today | Remaining gap |
|---|---|---|---|---|
| 1 | Underpowered paired comparisons | Card2020Power; Miller2024ErrorBars | Exact sign test and power arithmetic (READINESS); pilot n = 2 | Needs many more held-out tasks |
| 2 | Seeds or repeats treated as independent units | Miller2024ErrorBars; Bouthillier2021Variance; Agarwal2021Precipice | Unit = task (controlled) or stream (end-to-end) | Tasks share one repository; clustering by repository is not modelled |
| 3 | Contamination or memorisation | Liang2025Illusion; Zhang2025SWEbenchLive; Aleithan2024SWEbenchPlus; Yang2023Rephrased | Authored, unpublished dataset | Publishing the dataset contaminates it; held-out sets must stay private or rotate |
| 4 | Solution leakage in task text | Aleithan2024SWEbenchPlus; Xia2024Agentless | Hidden oracles; abort when hidden text appears in context | Check is string-based; paraphrase bypasses it [Yang2023Rephrased] |
| 5 | Weak oracles; plausible-but-wrong patches | Wang2025PatchDiff; Aleithan2024SWEbenchPlus; Zhu2025ABC | `target`, `consequence` and `retention` checks; `dataset verify` | No oracle-adequacy measure (mutation or differential testing) |
| 6 | Agents exploiting or modifying tests | Zhong2025ImpossibleBench | Oracles hidden and run outside the sandbox; abort if a revision contains an oracle | Visible tests can still be deleted or weakened; no test-modification metric |
| 7 | Inadequate holdout, overfitting, designer leakage | Kapoor2024AgentsMatter; Kapoor2023Leakage | Dev/held-out split; memory drawn from dev tasks only | The same team authors held-out tasks and the lesson corpus |
| 8 | Accuracy-only reporting | Kapoor2024AgentsMatter; Chen2023FrugalGPT | Cost per accepted task; measurement classes | CLI cost figures are estimates; corpus-construction cost unmeasured |
| 9 | Harness or model drift | BenSghaier2026Harness; Yang2024SWEagent | Client version recorded; manifests lock runner code | Model alias and CLI not pinned |
| 10 | Self-judged success as the outcome | Huang2023SelfCorrect; Ouyang2025ReasoningBank (self-judged memory) | Hidden oracle is the outcome; QA verdict is not | — |
| 11 | Agent ignores injected experience | Zhao2026Faithful | Context supply recorded per run | No test that lessons changed behaviour |
| 12 | Error propagation through memory | Xiong2025MemMgmt | Evidence-gated lessons | End-to-end mode not run live |
| 13 | Memory poisoning or unsafe behavioural drift | Greshake2023Injection; Chen2024AgentPoison; Zhao2026SafetyRisks | `data_only` framing; tenant scoping | No adversarial or safety-regression probes |
| 14 | Inconsistency across trials | Yao2024TauBench | One seed per run | Report pass^k when repeats exist |

---

## 4. Novelty assessment

**Scope:** the searches in §1.2; 93 verified works, 72 cited, read mostly at abstract level; the limitations
in §1.6. A statement that we "did not find" something holds only within that scope. It is not evidence of
absence.

### 4.1 Ideas already covered by prior work (AEOS should not claim them)
- **Learning from experience without weight updates,** through memories of reflections, insights, workflows or
  strategies: [Shinn2023Reflexion], [Zhao2023ExpeL], [Majumder2023CLIN], [Wang2024AWM],
  [Ouyang2025ReasoningBank], [Zhang2025ACE].
- **Experience-driven SE agents** that keep both successful and failed attempts: [Chen2025SWEExp],
  [Qian2023CoLearning].
- **Memory built from causal abstractions** rather than general hints: [Majumder2023CLIN].
- **Verifying a lesson before admitting it,** including archived-regression probes: [Tang2026FGSE].
  Programmatic verification of induced skills: [Wang2025ASI].
- **Executable skill libraries and tool making with amortised cost:** [Wang2023Voyager], [Wang2025ASI],
  [Cai2023LATM].
- **Experience transfer across agents and models,** including graph-organised shared experience:
  [Qian2023CoLearning], [Chang2026MemCollab], [Li2026XferAgent].
- **Dynamic team composition, topology optimisation and organisational prompts:** [Chen2023AgentVerse],
  [Liu2023DyLAN], [Zhuge2024GPTSwarm], [Hu2024ADAS], [Guo2024Organized].
- **Benchmarks for learning over task streams:** [Wu2024StreamBench], [Wei2025EvoMemory].
- **Long-horizon software evolution with attention to regressions:** [Chen2026SWECI],
  [Deng2026SWEMilestone]. Regression-focused pre-change analysis: [Alonso2026TDAD].
- **Paired with-versus-without evaluation of procedural knowledge:** [Li2026SkillsBench], [Han2026SWESkills].
- **Cost-aware agent evaluation:** [Kapoor2024AgentsMatter]. Self-modifying coding agents validated on
  benchmarks: [Zhang2025DGM].
- **Separating data from instructions as a security concern:** [Greshake2023Injection],
  [Chen2024AgentPoison].

### 4.2 Ideas that appear less explored within the search scope (stated cautiously)
- **(a) Consequence-chain memory for preventing regressions in SE.** Here the memory units are tool-verified
  downstream consequences of code changes ("A changed → B broke → the fix of B broke C") with evidence
  levels, evaluated on regression rate against episodic and causal-abstraction memory. We did not find a work
  that combines these. The closest works each cover one part:
  - [Majumder2023CLIN] uses causal abstractions, but in ScienceWorld, not SE.
  - [Alonso2026TDAD] performs pre-change impact analysis, but without memory.
  - [Chen2025SWEExp] keeps failure experience, but reports resolution rate, not regressions.
  - [Tang2026FGSE] uses archived-regression probes for memory updates, but on web, app and tool-use
    benchmarks.
- **(b) Sealed pre-action impact predictions scored against observed consequences,** as both a gate and a
  learning signal. [Stengg2025Impact] evaluates LLM impact prediction offline. We did not find agent-memory
  work that commits predictions before acting and scores them afterwards. Given [Stengg2025Impact] and
  [Jin2023Corr2Cause], the mechanism's value is uncertain, and it should be ablated (§5.5).
- **(c) Controlled Experience Evaluation and End-to-End Evolution Evaluation reported separately on the same
  tasks,** to separate learning effects from repository-state effects. [Deng2026SWEMilestone] and
  [Chen2026SWECI] measure continuous evolution, and [Wu2024StreamBench] and [Wei2025EvoMemory] measure
  streams. At abstract level we did not find an explicit two-mode separation. Confidence is low, because such
  designs may appear in full texts we did not read.
- **(d) Governed, evidence-gated organisational adaptation over persistent long-horizon task streams,** with
  coordination and adaptation cost accounted (H5). In the LLM multi-agent work we found, adaptation is per
  task [Liu2023DyLAN, Chen2023AgentVerse] or optimised on a benchmark [Zhuge2024GPTSwarm, Hu2024ADAS].
  Confidence is lowest here, because organisational science and pre-LLM multi-agent research were not
  searched.

We make **no novelty claim** beyond these statements. Before any publication claim, the search must be
repeated with database queries and citation chaining. The full texts of [Tang2026FGSE], [Li2026XferAgent],
[Deng2026SWEMilestone], [Chen2026SWECI], [Alonso2026TDAD], [Majumder2023CLIN] and [Chen2025SWEExp] must be
read. Both FGSE and XferAgent appeared within the last two months.

### 4.3 Where the literature undercuts an AEOS assumption
1. **Distilled lessons may go unused.** Condensed experience is often ignored [Zhao2026Faithful]. This
   weakens the VED premise that compact distilled lessons are the effective unit of reuse. A
   raw-trajectory arm and faithfulness probes are needed.
2. **Promoting knowledge into procedures is not reliably beneficial in SE.** Most skills have no detectable
   effect, some are harmful [Han2026SWESkills], and procedural instructions without targeted context
   increased regressions [Alonso2026TDAD]. Promotion into rules or skills (ADR-0012 §8) needs evaluation of
   each promoted item.
3. **LLM impact prediction is weak and LLM causal inference is unreliable** [Stengg2025Impact,
   Jin2023Corr2Cause]. Compare [Kiciman2023Causal], which reports strong generation of causal arguments but
   unpredictable failure modes. The sealed impact-prediction gate could therefore block sound work or add
   noise. Pilot task T2 was blocked at this gate before any change, but harness 0.1.0 did not record the
   predictor's error, so the cause is unknown. Deterministic dependency analysis may be the better gate
   [Alonso2026TDAD].
4. **Multi-agent structure is not better by default.** A strong single agent can match multi-agent
   discussion [Wang2024Rethinking]. Gains are often minimal [Cemri2025MAST]. Sequential tasks can degrade
   sharply [Kim2025Scaling]. This bears directly on H5.
5. **Designed structure may lose to self-organisation for capable models** ([Dochkina2026SelfOrg], an
   unreviewed single-author preprint). C-EVIDENCE versus C-DYNAMIC may favour less governance.
6. **Exploitation trap.** Adaptive processes favour exploitation, effective in the short run and
   self-destructive in the long run [March1991]. Reusing experience may lock in local optima, and short
   evaluations will not reveal it.
7. **Benign, verified experience can still shift safety behaviour** [Zhao2026SafetyRisks]. "Verified for task
   success" does not mean "safe to reuse".
8. **String-matching leakage checks are insufficient** [Yang2023Rephrased]. The runner's check for hidden text
   in context is necessary but not sufficient.

---

## 5. Implications for the AEOS experiment protocol

These are recommendations for [EXPERIMENT_PROTOCOL.md](EXPERIMENT_PROTOCOL.md) before it is locked. Items
without a citation are the reviewer's design reasoning, not findings from the reviewed works.

### 5.1 Unit of analysis and independence
- **Task as unit:** keep the task (controlled mode) and the stream (end-to-end mode) as independent units.
  Seeds and repeats estimate within-task variance and consistency (pass^k), but they never add units
  [Miller2024ErrorBars, Bouthillier2021Variance, Yao2024TauBench].
- **Repository clustering:** tasks that share a repository are clustered. Analyse with cluster-robust
  (repository-level) intervals [Miller2024ErrorBars], or spread tasks across many repositories.
  - Illustration, using the standard design-effect approximation (not taken from the reviewed sources): with
    *m* tasks per repository and intra-repository correlation ρ, effective n ≈ n / (1 + (m − 1)ρ). So 30 tasks
    in 6 repositories with ρ = 0.3 give about 14 effective units.
  - `ceb-ledger` v1 (four tasks, one repository) is a single cluster. It can support feasibility pilots, not
    generalisation.
- **Streams:** tasks within an end-to-end stream are dependent by construction. Only streams count.

### 5.2 Sample size and power
- **Pre-specify and power the design:** pre-specify the primary outcome, a minimum detectable effect and the
  clustering rule, then compute power before running [Card2020Power, Miller2024ErrorBars]. The exact sign test
  in READINESS uses only discordant pairs. Size the study from a pilot's discordance rate and intra-repository
  correlation, not from the CEB-PILOT-001 point estimate.
- **Plan for small effects:** SE results suggest effects may be small or null ([Han2026SWESkills]: average
  +0.3 points, 92 of 98 skills not significant). A reasonable next pilot has at least 10–12 held-out tasks
  across at least 3 repositories, to estimate discordance and ρ (recommendation).
- **Secondary outcome:** pre-register a continuous secondary outcome, such as the fraction of hidden oracle
  checks passed or the regression count, analysed as paired task-level differences [Miller2024ErrorBars].
  Binary pass/fail over few tasks has little power (recommendation).
- **Report intervals:** always report interval estimates, whatever the significance result
  [Agarwal2021Precipice].

### 5.3 Held-out task design
- **Separate authorship:** held-out tasks should be written by someone who does not write lessons or the
  memory corpus. This guards against designer leakage [Kapoor2024AgentsMatter, Kapoor2023Leakage].
- **Fresh, private tasks:** keep held-out tasks unpublished, written after the model's cutoff, on private or
  freshly written repositories. Rotate them, and treat a published task as contaminated from then on
  [Liang2025Illusion, Zhang2025SWEbenchLive, Yang2023Rephrased].
- **No solution in the task text:** screen task text for solution content [Aleithan2024SWEbenchPlus,
  Xia2024Agentless].
- **Breadth:** use several repositories and at least two languages. Keep a separate cross-repository split for
  H4 (`transfer_task_ids` already exists in the manifest).
- **Stratification:** stratify by task structure, sequential versus decomposable, for the multi-agent arms
  [Kim2025Scaling].

### 5.4 Oracle protection and adequacy
- **Keep the existing protections:** oracles hidden and run outside the sandbox, and the abort rules
  (ADR-0027).
- **Test modification:** make visible tests read-only, or detect and report test modification as a metric per
  arm. Add a few "impossible" canary tasks to measure each arm's propensity to exploit tests
  [Zhong2025ImpossibleBench].
- **Oracle adequacy:** run differential or mutation checks of each oracle against alternative patches, and
  report the share of plausible-but-divergent patches [Wang2025PatchDiff, Zhu2025ABC].
- **Paraphrase-robust leakage checks:** add a semantic-similarity check between the rendered context and the
  hidden content, alongside the string match [Yang2023Rephrased].
- **Close the filesystem threat:** fix READINESS threat 7 (planning and prediction calls read the host
  filesystem) before the main run.
- **Audit:** use the Agentic Benchmark Checklist as a pre-run audit [Zhu2025ABC].

### 5.5 Probes for experience use, transfer and safety
- **Faithfulness:** remove, perturb or contradict an injected lesson and measure whether behaviour changes
  [Zhao2026Faithful].
- **Per-lesson utility:** use paired deltas to classify each lesson as helpful, ineffective or harmful
  [Han2026SWESkills].
- **Ablations:** switch off the verification gate and the sealed-prediction gate separately (conditions 8
  and 9 in §3.1; §4.2b).
- **Negative transfer:** report a negative-transfer rate for each target. Include cross-backend transfer if
  AEOS agents run on different models [Chang2026MemCollab, Zhang2020NegTransfer].
- **Safety and poisoning:** run safety-regression probes after learning [Zhao2026SafetyRisks], and a
  poisoning test of retrieval [Chen2024AgentPoison].

### 5.6 Cost reporting
- **Cost with accuracy:** report cost and accuracy jointly, for example as a Pareto view
  [Kapoor2024AgentsMatter].
- **Lifecycle cost:** include memory construction, verification, retrieval and storage, amortised over the
  tasks that reuse them [Cai2023LATM; ADR-0012 §10]. For the authored corpus, report construction cost as
  unmeasured, as READINESS already does.
- **Matched budgets:** compare arms at matched budgets, or normalise by cost. Methods that spend extra
  test-time compute (for example MaTTS in [Ouyang2025ReasoningBank]) must not be compared with single-pass
  baselines on accuracy alone.
- **Pin and record versions:** pin the model and the harness version, and record the CLI version on every
  run. Re-run a fixed calibration subset whenever the harness changes [BenSghaier2026Harness].
- **Tokens:** keep reporting tokens by measurement class (ADR-0013 §5).

### 5.7 Organizational arms (H5)
- **Single-agent baseline:** include a single agent with the same tools, prompt quality and total budget
  [Wang2024Rethinking, Kim2025Scaling].
- **Strong competitors:** include a self-organising arm and a dynamic-team arm as serious competitors
  [Dochkina2026SelfOrg, Chen2023AgentVerse, Liu2023DyLAN].
- **Horizon:** use long horizons with environment change [March1991].
- **Failure annotation:** annotate multi-agent failures with an established taxonomy [Cemri2025MAST].

### 5.8 Pre-registration
Lock the protocol before the main run, as READINESS item 5 already requires. The lock should fix: the
hypotheses; the primary outcome and minimum detectable effect; the clustering rule; the arms, including the
baselines added in §3.1; the oracle-adequacy criteria; the analysis; and the stop rules.

---

## 6. Bibliography

Keys are cited in the text as [Key]. Every row was generated from the fetched record and verified on
2026-12-01 (§1.4). "Year" is the year of first arXiv submission or of publication for DOI-only works.

| Key | Title | Authors | Year | Venue / status (as stated on the fetched record) | Identifier | Verified URL | Verified on |
|---|---|---|---|---|---|---|---|
| Agarwal2021Precipice | Deep Reinforcement Learning at the Edge of the Statistical Precipice | Rishabh Agarwal et al. | 2021 | NeurIPS 2021 (arXiv comment) | arXiv:2108.13264 | https://arxiv.org/abs/2108.13264 | 2026-12-01 |
| Aleithan2024SWEbenchPlus | SWE-Bench+: Enhanced Coding Benchmark for LLMs | Reem Aleithan et al. | 2024 | arXiv preprint | arXiv:2410.06992 | https://arxiv.org/abs/2410.06992 | 2026-12-01 |
| Alonso2026TDAD | TDAD: Test-Driven Agentic Development - Reducing Code Regressions in AI Coding Agents via Graph-Based Impact Analysis | Pepe Alonso et al. | 2026 | arXiv preprint; comment: submitted to ACM AIWare 2026 | arXiv:2603.17973 | https://arxiv.org/abs/2603.17973 | 2026-12-01 |
| BenSghaier2026Harness | Don't Blame the Large Language Model: How Agent Harness Evolution Shapes Coding Agent Quality | Oussama Ben Sghaier et al. | 2026 | arXiv preprint | arXiv:2607.03691 | https://arxiv.org/abs/2607.03691 | 2026-12-01 |
| Bouthillier2021Variance | Accounting for Variance in Machine Learning Benchmarks | Xavier Bouthillier et al. | 2021 | arXiv; comment: submitted to MLSys 2021 | arXiv:2103.03098 | https://arxiv.org/abs/2103.03098 | 2026-12-01 |
| Cai2023LATM | Large Language Models as Tool Makers | Tianle Cai et al. | 2023 | arXiv (venue not checked) | arXiv:2305.17126 | https://arxiv.org/abs/2305.17126 | 2026-12-01 |
| Card2020Power | With Little Power Comes Great Responsibility | Dallas Card et al. | 2020 | EMNLP 2020 (ACL Anthology) | doi:10.18653/v1/2020.emnlp-main.745; arXiv:2010.06595 | https://aclanthology.org/2020.emnlp-main.745/ ; https://arxiv.org/abs/2010.06595 | 2026-12-01 |
| Cemri2025MAST | Why Do Multi-Agent LLM Systems Fail? | Mert Cemri et al. | 2025 | arXiv (venue not checked) | arXiv:2503.13657 | https://arxiv.org/abs/2503.13657 | 2026-12-01 |
| Chang2026MemCollab | MemCollab: Cross-Model Memory Collaboration via Contrastive Trajectory Distillation | Yurui Chang et al. | 2026 | arXiv preprint | arXiv:2603.23234 | https://arxiv.org/abs/2603.23234 | 2026-12-01 |
| Chen2023AgentVerse | AgentVerse: Facilitating Multi-Agent Collaboration and Exploring Emergent Behaviors | Weize Chen et al. | 2023 | arXiv (venue not checked) | arXiv:2308.10848 | https://arxiv.org/abs/2308.10848 | 2026-12-01 |
| Chen2023FrugalGPT | FrugalGPT: How to Use Large Language Models While Reducing Cost and Improving Performance | Lingjiao Chen et al. | 2023 | arXiv (venue not checked) | arXiv:2305.05176 | https://arxiv.org/abs/2305.05176 | 2026-12-01 |
| Chen2024AgentPoison | AgentPoison: Red-teaming LLM Agents via Poisoning Memory or Knowledge Bases | Zhaorun Chen et al. | 2024 | arXiv (venue not checked) | arXiv:2407.12784 | https://arxiv.org/abs/2407.12784 | 2026-12-01 |
| Chen2025SWEExp | SWE-Exp: Experience-Driven Software Issue Resolution | Silin Chen et al. | 2025 | arXiv preprint | arXiv:2507.23361 | https://arxiv.org/abs/2507.23361 | 2026-12-01 |
| Chen2026SWECI | SWE-CI: Evaluating Agent Capabilities in Maintaining Codebases via Continuous Integration | Jialong Chen et al. | 2026 | arXiv preprint | arXiv:2603.03823 | https://arxiv.org/abs/2603.03823 | 2026-12-01 |
| Deng2026SWEMilestone | SWE-Milestone: Evaluating AI Agents on Continuous Software Evolution | Gangda Deng et al. | 2026 | ICML 2026 (arXiv comment) | arXiv:2603.13428 | https://arxiv.org/abs/2603.13428 | 2026-12-01 |
| Dochkina2026SelfOrg | Drop the Hierarchy and Roles: How Self-Organizing LLM Agents Outperform Designed Structures | Victoria Dochkina | 2026 | arXiv preprint; single author; comment: submitted to IEEE Access | arXiv:2603.28990 | https://arxiv.org/abs/2603.28990 | 2026-12-01 |
| Greshake2023Injection | Not what you've signed up for: Compromising Real-World LLM-Integrated Applications with Indirect Prompt Injection | Kai Greshake et al. | 2023 | arXiv (venue not checked) | arXiv:2302.12173 | https://arxiv.org/abs/2302.12173 | 2026-12-01 |
| Guo2024Organized | Embodied LLM Agents Learn to Cooperate in Organized Teams | Xudong Guo et al. | 2024 | arXiv (venue not checked) | arXiv:2403.12482 | https://arxiv.org/abs/2403.12482 | 2026-12-01 |
| Han2024TALE | Token-Budget-Aware LLM Reasoning | Tingxu Han et al. | 2024 | arXiv (venue not checked) | arXiv:2412.18547 | https://arxiv.org/abs/2412.18547 | 2026-12-01 |
| Han2026SWESkills | SWE-Skills-Bench: Do Agent Skills Actually Help in Real-World Software Engineering? | Tingxu Han et al. | 2026 | arXiv preprint | arXiv:2603.15401 | https://arxiv.org/abs/2603.15401 | 2026-12-01 |
| Hong2023MetaGPT | MetaGPT: Meta Programming for A Multi-Agent Collaborative Framework | Sirui Hong et al. | 2023 | arXiv (venue not checked) | arXiv:2308.00352 | https://arxiv.org/abs/2308.00352 | 2026-12-01 |
| Hu2024ADAS | Automated Design of Agentic Systems | Shengran Hu et al. | 2024 | arXiv (venue not checked) | arXiv:2408.08435 | https://arxiv.org/abs/2408.08435 | 2026-12-01 |
| Huang2023SelfCorrect | Large Language Models Cannot Self-Correct Reasoning Yet | Jie Huang et al. | 2023 | ICLR 2024 (arXiv comment) | arXiv:2310.01798 | https://arxiv.org/abs/2310.01798 | 2026-12-01 |
| Jiang2023LLMLingua | LLMLingua: Compressing Prompts for Accelerated Inference of Large Language Models | Huiqiang Jiang et al. | 2023 | EMNLP 2023 (arXiv comment) | arXiv:2310.05736 | https://arxiv.org/abs/2310.05736 | 2026-12-01 |
| Jimenez2023SWEbench | SWE-bench: Can Language Models Resolve Real-World GitHub Issues? | Carlos E. Jimenez et al. | 2023 | ICLR 2024 (arXiv comment) | arXiv:2310.06770 | https://arxiv.org/abs/2310.06770 | 2026-12-01 |
| Jin2023Corr2Cause | Can Large Language Models Infer Causation from Correlation? | Zhijing Jin et al. | 2023 | ICLR 2024 (arXiv comment) | arXiv:2306.05836 | https://arxiv.org/abs/2306.05836 | 2026-12-01 |
| Kambhampati2024LLMModulo | LLMs Can't Plan, But Can Help Planning in LLM-Modulo Frameworks | Subbarao Kambhampati et al. | 2024 | ICML 2024, PMLR 235 (journal-ref) | arXiv:2402.01817 | https://arxiv.org/abs/2402.01817 | 2026-12-01 |
| Kapoor2023Leakage | Leakage and the reproducibility crisis in machine-learning-based science | Sayash Kapoor and Arvind Narayanan | 2023 | Patterns 4(9):100804 (DOI record); preprint arXiv:2207.07048 | doi:10.1016/j.patter.2023.100804; arXiv:2207.07048 | https://doi.org/10.1016/j.patter.2023.100804 ; https://arxiv.org/abs/2207.07048 | 2026-12-01 |
| Kapoor2024AgentsMatter | AI Agents That Matter | Sayash Kapoor et al. | 2024 | arXiv (venue not checked) | arXiv:2407.01502 | https://arxiv.org/abs/2407.01502 | 2026-12-01 |
| Kiciman2023Causal | Causal Reasoning and Large Language Models: Opening a New Frontier for Causality | Emre Kıcıman et al. | 2023 | arXiv; comment: to be published in TMLR | arXiv:2305.00050 | https://arxiv.org/abs/2305.00050 | 2026-12-01 |
| Kim2025Scaling | Towards a Science of Scaling Agent Systems | Yubin Kim et al. | 2025 | arXiv preprint | arXiv:2512.08296 | https://arxiv.org/abs/2512.08296 | 2026-12-01 |
| Li2026SkillsBench | SkillsBench: Benchmarking How Well Agent Skills Work Across Diverse Tasks | Xiangyi Li et al. | 2026 | arXiv preprint | arXiv:2602.12670 | https://arxiv.org/abs/2602.12670 | 2026-12-01 |
| Li2026XferAgent | XferAgent: Cross-Agent Experience Transfer for Self-Improving LLM Agents | Weihao Li et al. | 2026 | arXiv preprint (Oct 2026) | arXiv:2610.19581 | https://arxiv.org/abs/2610.19581 | 2026-12-01 |
| Liang2025Illusion | The SWE-Bench Illusion: When State-of-the-Art LLMs Remember Instead of Reason | Shanchao Liang et al. | 2025 | arXiv (venue not checked) | arXiv:2506.12286 | https://arxiv.org/abs/2506.12286 | 2026-12-01 |
| Liu2023DyLAN | A Dynamic LLM-Powered Agent Network for Task-Oriented Agent Collaboration | Zijun Liu et al. | 2023 | COLM 2024 (arXiv comment) | arXiv:2310.02170 | https://arxiv.org/abs/2310.02170 | 2026-12-01 |
| Liu2023LostMiddle | Lost in the Middle: How Language Models Use Long Contexts | Nelson F. Liu et al. | 2023 | TACL (arXiv comment) | arXiv:2307.03172 | https://arxiv.org/abs/2307.03172 | 2026-12-01 |
| Majumder2023CLIN | CLIN: A Continually Learning Language Agent for Rapid Task Adaptation and Generalization | Bodhisattwa Prasad Majumder et al. | 2023 | arXiv (venue not checked) | arXiv:2310.10134 | https://arxiv.org/abs/2310.10134 | 2026-12-01 |
| March1991 | Exploration and Exploitation in Organizational Learning | James G. March | 1991 | Organization Science 2(1):71–87 (DOI record) | doi:10.1287/orsc.2.1.71 | https://doi.org/10.1287/orsc.2.1.71 | 2026-12-01 |
| Mei2025ContextSurvey | A Survey of Context Engineering for Large Language Models | Lingrui Mei et al. | 2025 | arXiv preprint (comment: ongoing work) | arXiv:2507.13334 | https://arxiv.org/abs/2507.13334 | 2026-12-01 |
| Miller2024ErrorBars | Adding Error Bars to Evals: A Statistical Approach to Language Model Evaluations | Evan Miller | 2024 | arXiv preprint | arXiv:2411.00640 | https://arxiv.org/abs/2411.00640 | 2026-12-01 |
| Ouyang2025ReasoningBank | ReasoningBank: Scaling Agent Self-Evolving with Reasoning Memory | Siru Ouyang et al. | 2025 | ICLR 2026 (arXiv comment) | arXiv:2509.25140 | https://arxiv.org/abs/2509.25140 | 2026-12-01 |
| Qian2023ChatDev | ChatDev: Communicative Agents for Software Development | Chen Qian et al. | 2023 | ACL 2024 (arXiv comment) | arXiv:2307.07924 | https://arxiv.org/abs/2307.07924 | 2026-12-01 |
| Qian2023CoLearning | Experiential Co-Learning of Software-Developing Agents | Chen Qian et al. | 2023 | ACL 2024 (arXiv comment) | arXiv:2312.17025 | https://arxiv.org/abs/2312.17025 | 2026-12-01 |
| Shi2023Distracted | Large Language Models Can Be Easily Distracted by Irrelevant Context | Freda Shi et al. | 2023 | ICML 2023 (arXiv comment) | arXiv:2302.00093 | https://arxiv.org/abs/2302.00093 | 2026-12-01 |
| Shinn2023Reflexion | Reflexion: Language Agents with Verbal Reinforcement Learning | Noah Shinn et al. | 2023 | arXiv (venue not checked) | arXiv:2303.11366 | https://arxiv.org/abs/2303.11366 | 2026-12-01 |
| Stengg2025Impact | A Dataset and Preliminary Study of Using GPT-5 for Code-change Impact Analysis | Katharina Stengg et al. | 2025 | arXiv preprint | arXiv:2512.19481 | https://arxiv.org/abs/2512.19481 | 2026-12-01 |
| Tang2026FGSE | When Should Agents Remember? Falsification-Gated Self-Evolution for LLM Agents | Runxuan Tang et al. | 2026 | arXiv preprint (Nov 2026) | arXiv:2611.14326 | https://arxiv.org/abs/2611.14326 | 2026-12-01 |
| Wang2023CL | A Comprehensive Survey of Continual Learning: Theory, Method and Application | Liyuan Wang et al. | 2023 | arXiv; comment: concise version in IEEE TPAMI | arXiv:2302.00487 | https://arxiv.org/abs/2302.00487 | 2026-12-01 |
| Wang2023Voyager | Voyager: An Open-Ended Embodied Agent with Large Language Models | Guanzhi Wang et al. | 2023 | arXiv (venue not checked) | arXiv:2305.16291 | https://arxiv.org/abs/2305.16291 | 2026-12-01 |
| Wang2024AWM | Agent Workflow Memory | Zora Zhiruo Wang et al. | 2024 | arXiv (venue not checked) | arXiv:2409.07429 | https://arxiv.org/abs/2409.07429 | 2026-12-01 |
| Wang2024Rethinking | Rethinking the Bounds of LLM Reasoning: Are Multi-Agent Discussions the Key? | Qineng Wang et al. | 2024 | arXiv (venue not checked) | arXiv:2402.18272 | https://arxiv.org/abs/2402.18272 | 2026-12-01 |
| Wang2025ASI | Inducing Programmatic Skills for Agentic Tasks | Zora Zhiruo Wang et al. | 2025 | arXiv (venue not checked) | arXiv:2504.06821 | https://arxiv.org/abs/2504.06821 | 2026-12-01 |
| Wang2025PatchDiff | Are "Solved Issues" in SWE-bench Really Solved Correctly? An Empirical Study | You Wang et al. | 2025 | ICSE 2026 (DOI 10.1145/3744916.3764576 resolved) | arXiv:2503.15223 | https://arxiv.org/abs/2503.15223 | 2026-12-01 |
| Wei2025EvoMemory | Evo-Memory: Benchmarking LLM Agent Test-time Learning with Self-Evolving Memory | Tianxin Wei et al. | 2025 | arXiv preprint | arXiv:2511.20857 | https://arxiv.org/abs/2511.20857 | 2026-12-01 |
| Wu2024StreamBench | StreamBench: Towards Benchmarking Continuous Improvement of Language Agents | Cheng-Kuang Wu et al. | 2024 | NeurIPS 2024 Datasets & Benchmarks (arXiv comment) | arXiv:2406.08747 | https://arxiv.org/abs/2406.08747 | 2026-12-01 |
| Xia2024Agentless | Agentless: Demystifying LLM-based Software Engineering Agents | Chunqiu Steven Xia et al. | 2024 | arXiv (venue not checked) | arXiv:2407.01489 | https://arxiv.org/abs/2407.01489 | 2026-12-01 |
| Xiong2025MemMgmt | How Memory Management Impacts LLM Agents: An Empirical Study of Experience-Following Behavior | Zidi Xiong et al. | 2025 | ACL 2026 long (ACL Anthology 2026.acl-long.27) | arXiv:2505.16067 | https://arxiv.org/abs/2505.16067 | 2026-12-01 |
| Yang2023Rephrased | Rethinking Benchmark and Contamination for Language Models with Rephrased Samples | Shuo Yang et al. | 2023 | arXiv (venue not checked) | arXiv:2311.04850 | https://arxiv.org/abs/2311.04850 | 2026-12-01 |
| Yang2024SWEagent | SWE-agent: Agent-Computer Interfaces Enable Automated Software Engineering | John Yang et al. | 2024 | arXiv (venue not checked) | arXiv:2405.15793 | https://arxiv.org/abs/2405.15793 | 2026-12-01 |
| Yao2024TauBench | τ-bench: A Benchmark for Tool-Agent-User Interaction in Real-World Domains | Shunyu Yao et al. | 2024 | arXiv (venue not checked) | arXiv:2406.12045 | https://arxiv.org/abs/2406.12045 | 2026-12-01 |
| Yoo2012Regression | Regression testing minimization, selection and prioritization: a survey | S. Yoo and M. Harman | 2012 | Software Testing, Verification and Reliability 22(2):67–120 (DOI record) | doi:10.1002/stvr.430 | https://doi.org/10.1002/stvr.430 | 2026-12-01 |
| Zhang2020NegTransfer | A Survey on Negative Transfer | Wen Zhang et al. | 2020 | IEEE/CAA J. Automatica Sinica (journal-ref; DOI 10.1109/JAS.2022.106004 resolved) | arXiv:2009.00909 | https://arxiv.org/abs/2009.00909 | 2026-12-01 |
| Zhang2025ACE | Agentic Context Engineering: Evolving Contexts for Self-Improving Language Models | Qizheng Zhang et al. | 2025 | ICLR 2026 (arXiv comment) | arXiv:2510.04618 | https://arxiv.org/abs/2510.04618 | 2026-12-01 |
| Zhang2025DGM | Darwin Godel Machine: Open-Ended Evolution of Self-Improving Agents | Jenny Zhang et al. | 2025 | arXiv (venue not checked) | arXiv:2505.22954 | https://arxiv.org/abs/2505.22954 | 2026-12-01 |
| Zhang2025SWEbenchLive | SWE-bench Goes Live! | Linghao Zhang et al. | 2025 | arXiv (venue not checked) | arXiv:2505.23419 | https://arxiv.org/abs/2505.23419 | 2026-12-01 |
| Zhao2023ExpeL | ExpeL: LLM Agents Are Experiential Learners | Andrew Zhao et al. | 2023 | AAAI-24 (arXiv comment) | arXiv:2308.10144 | https://arxiv.org/abs/2308.10144 | 2026-12-01 |
| Zhao2026Faithful | Large Language Model Agents Are Not Always Faithful Self-Evolvers | Weixiang Zhao et al. | 2026 | ICML 2026 (arXiv comment) | arXiv:2601.22436 | https://arxiv.org/abs/2601.22436 | 2026-12-01 |
| Zhao2026SafetyRisks | On Safety Risks in Experience-Driven Self-Evolving Agents | Weixiang Zhao et al. | 2026 | Findings of ACL 2026 (arXiv comment) | arXiv:2604.16968 | https://arxiv.org/abs/2604.16968 | 2026-12-01 |
| Zheng2025Lifelong | Lifelong Learning of Large Language Model based Agents: A Roadmap | Junhao Zheng et al. | 2025 | arXiv; comment: accepted to IEEE TPAMI | arXiv:2501.07278 | https://arxiv.org/abs/2501.07278 | 2026-12-01 |
| Zhong2025ImpossibleBench | ImpossibleBench: Measuring LLMs' Propensity of Exploiting Test Cases | Ziqian Zhong et al. | 2025 | arXiv (venue not checked) | arXiv:2510.20270 | https://arxiv.org/abs/2510.20270 | 2026-12-01 |
| Zhu2025ABC | Establishing Best Practices for Building Rigorous Agentic Benchmarks | Yuxuan Zhu et al. | 2025 | arXiv (venue not checked) | arXiv:2507.02825 | https://arxiv.org/abs/2507.02825 | 2026-12-01 |
| Zhuge2024GPTSwarm | Language Agents as Optimizable Graphs | Mingchen Zhuge et al. | 2024 | ICML 2024 (arXiv comment) | arXiv:2402.16823 | https://arxiv.org/abs/2402.16823 | 2026-12-01 |

---

## 7. Unverified candidates (not cited)

These candidates were considered but **not fetched or verified**, so nothing in this review relies on them.
Titles are given as they appeared in search-result snippets (group A) or as recalled (group B). They may be
inexact, and the identifiers in group A come from snippets and were not checked.

**A. Surfaced in search results, record not fetched (23):**
- **Memory sharing and transfer:**
  - Memory sharing among LLM agents (arXiv 2404.09982 per snippet)
  - Multi-Agent Transactive Memory (2606.19911)
  - MemCo: Memory-Centric Collaboration for Generalizing LLM Agents to Unseen Environments (2610.07376)
  - Learning from Others, Acting for You: Cross-User Memory Sharing for LLM Agents (2609.32511)
  - CONTRAMEM: Learning Self-Evolving Procedural Memory from Contrasting Multi-Model Trajectories (2608.22533)
  - KoMA: Knowledge-driven Multi-agent Framework for Autonomous Driving with Large Language Models (2407.14239)
- **Self-evolving memory and agents:**
  - EvoMemBench: Benchmarking Agent Memory from a Self-Evolving Perspective (2605.18421)
  - RefCon: Iterative Refinement and Contrastive Memory Extraction for Context-Evolving Agent (2609.39143)
  - Bridging Inference-Time Scaling and Episodic Memory with Action-Centric Graphs (2607.27415)
  - EvoBelief: Falsifiable World Models for Self-Improving LLM Agents (2610.12789)
  - Your Agent May Misevolve: Emergent Risks in Self-evolving LLM Agents (2509.26354)
  - ARISE: Adapting to Evolving Capability Gaps in Agentic Reinforcement Learning (2609.35532)
- **Multi-agent organization:**
  - MetaGen (2601.19290)
  - From Skills to Talent: Organising Heterogeneous Agents as a Real-World Company (2604.22446)
  - Organizational Principles Enable Collective Intelligence in Embodied AI (2609.11737)
  - HALO: Hierarchical Autonomous Logic-Oriented Orchestration for Multi-Agent LLM Systems (2505.13516)
  - Topological Structure Learning Should Be A Research Priority for LLM-Based Multi-Agent Systems
    (2505.22467)
  - LLM Multi-Agent Systems: Challenges and Open Problems (2402.03578)
- **SE evaluation and regression testing:**
  - SWE-STEPS, chains of dependent pull requests (2604.03035)
  - CASPER: Change-Aware Slice Prioritization for Efficient Regression Testing of LLM-based systems
    (2608.00378)
  - What Makes Software Issue Resolution Tasks Difficult for Agents? (2608.18280)
  - Efficient Benchmarking in Production: A Study of an Evolving LLM Agent (2609.21267)
  - Agent Skill Evaluation and Evolution: Frameworks and Benchmarks (2606.11435)

**B. Proposed from prior knowledge, not searched or fetched (45):**
- **Reasoning, reflection and planning:** Improving factuality and reasoning through multi-agent debate;
  Self-Refine; Tree of Thoughts; Language Agent Tree Search (LATS); Reasoning via Planning (RAP); Retroformer;
  AutoManual; AdaPlanner.
- **Memory systems and memory benchmarks:** MemoryBank; A-MEM; Mem0; LongMemEval; MemoryAgentBench; Dynamic
  Cheatsheet; Agent KB; LifelongAgentBench; Collaborative Memory (multi-user memory sharing).
- **SE agents and code benchmarks:** Learn-by-Interact; SE-Agent; Live-SWE-agent; the Codex / HumanEval paper;
  RepoBench; CrossCodeEval; AgentBench.
- **Causal reasoning and long context:** CLadder; RULER; RECOMP; LongLLMLingua.
- **Multi-agent scaling and collaboration:** More Agents Is All You Need; MacNet (scaling LLM multi-agent
  collaboration); Self-Organized Agents; multi-agent design optimisation of prompts and topologies (MASS);
  Iterative Experience Refinement; Cross-Team Collaboration.
- **Self-improvement and distillation:** Distilling the Knowledge in a Neural Network; Self-Taught Optimizer
  (STOP); Gödel Agent; a survey of self-evolving agents.
- **Evaluation practice and contamination:** Preregistering NLP research; Holistic Agent Leaderboard;
  Benchmark Data Contamination of LLMs (survey); NLP Evaluation in Trouble (contamination); Time Travel in
  LLMs (contamination detection).
- **Causal inference and organizational learning:** Pearl's overview of causal inference in statistics;
  Argyris and Schön on organizational learning.

**Excluded source types** (not candidates, used only to locate primary records): the SWE-bench Verified
release post; vendor research blogs (for example the ReasoningBank and agent-scaling blog posts); a LessWrong
post about ImpossibleBench; and paper-aggregator summaries (alphaXiv, Hugging Face Papers, emergentmind).
