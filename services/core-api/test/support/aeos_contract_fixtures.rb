# Builds real, contract-valid, canonically sealed payloads bound to actual
# test enterprise/company/work-order/agent-run records so model and integration
# tests exercise genuine schema & invariant verification.
module AeosContractFixtures
  SAMPLE_LOCK_DIGEST = "sha256:1111111111111111111111111111111111111111111111111111111111111111".freeze

  def build_backend_descriptor(key: "deterministic-local-runner")
    {
      "schema" => "aeos.execution-backend/v1",
      "key" => key,
      "display_name" => "Deterministic Local Runner",
      "contract" => "agent_session",
      "provider" => "aeos-internal",
      "integration" => {
        "kind" => "internal_runtime",
        "entrypoint" => "@aeos/execution/deterministic-local-runner",
        "client_version_verified" => "0.1.0"
      },
      "availability" => {
        "status" => "available",
        "reason" => "Built-in deterministic runner verified in test suite.",
        "verified_at" => "2026-11-26",
        "evidence" => [ "packages/execution" ]
      },
      "authentication" => {
        "methods" => [ "none" ],
        "credential_boundary" => "runner_local"
      },
      "execution_modes" => [ "headless" ],
      "workspace" => {
        "required" => true,
        "isolation" => [ "git_worktree" ],
        "concurrent_writers" => false
      },
      "tools" => [ "file_read", "file_edit", "shell_test" ],
      "events" => {
        "structured" => true,
        "format" => "json",
        "partial_messages" => false
      },
      "session" => {
        "continuity" => "none",
        "interruption" => "process_signal"
      },
      "models" => {
        "selectable" => false,
        "pinned_versions_supported" => true
      },
      "usage_telemetry" => {
        "tokens" => "none",
        "cost" => "none",
        "quota_visibility" => "none"
      },
      "limits" => [
        { "kind" => "capability", "description" => "Deterministic test harness." }
      ],
      "terms" => {
        "unattended_use" => "permitted",
        "notes" => "In-repo deterministic runner.",
        "source_urls" => []
      }
    }
  end

  def seal_document(doc)
    body = doc.reject { |k, _| k == "seal" }
    body.merge("seal" => { "algorithm" => "sha256-canonical-json", "digest" => Aeos::CanonicalJson.digest(body) })
  end

  def build_impact_prediction(agent_run:, risk_level: "medium", depth: "standard", recorded_at: "2026-11-22T09:00:00Z", prediction_id: SecureRandom.uuid_v7)
    doc = {
      "schema" => "aeos.impact-prediction/v1",
      "id" => prediction_id,
      "scope" => {
        "enterprise_id" => agent_run.enterprise_id,
        "company_id" => agent_run.company_id,
        "company_key" => agent_run.company.key,
        "work_order_id" => agent_run.work_order_id,
        "execution_id" => agent_run.id
      },
      "recorded_at" => recorded_at,
      "recorded_by" => {
        "handle" => agent_run.agent.handle,
        "agent_id" => agent_run.agent_id
      },
      "risk_level" => risk_level,
      "depth" => depth,
      "change_summary" => "Update query scoping with bounded date filter and verify dashboard parity.",
      "repository_revision" => "4f9a1c2",
      "targets" => [
        { "kind" => "module", "ref" => "app/queries/monthly_activity_query.rb" }
      ],
      "predicted_effects" => [
        {
          "id" => "PE-1",
          "target" => { "kind" => "endpoint", "ref" => "GET /reports/monthly.csv" },
          "effect" => "Export finishes under timeout for large accounts.",
          "category" => "performance",
          "likelihood" => "high",
          "confidence" => "medium",
          "evidence_refs" => [ { "kind" => "code_reference", "ref" => "app/queries/monthly_activity_query.rb#L12" } ]
        }
      ],
      "invariants_at_risk" => [
        { "id" => "INV-1", "statement" => "Dashboard totals match exported CSV totals.", "source" => "business_rule" }
      ],
      "existing_tests" => [
        { "ref" => "test/integration/monthly_report_test.rb", "covers" => [ "PE-1" ] }
      ],
      "missing_tests" => [
        { "description" => "Parity check between dashboard and CSV export", "would_detect" => [ "INV-1" ] }
      ],
      "uncertainty" => "Time-zone boundary handling in downstream widgets was not inspected.",
      "supersedes" => nil
    }
    seal_document(doc)
  end

  def build_execution_metadata(agent_run:, started_at: "2026-11-22T08:58:00Z", ended_at: "2026-11-22T09:40:00Z", data_origin: "production", usage: nil)
    {
      "schema" => "aeos.execution-metadata/v1",
      "execution_id" => agent_run.id,
      "started_at" => started_at,
      "ended_at" => ended_at,
      "scope" => {
        "enterprise_id" => agent_run.enterprise_id,
        "company_id" => agent_run.company_id,
        "company_key" => agent_run.company.key,
        "agent_handle" => agent_run.agent.handle,
        "agent_id" => agent_run.agent_id,
        "work_order_id" => agent_run.work_order_id
      },
      "backend" => {
        "key" => agent_run.execution_backend.key,
        "contract" => agent_run.execution_backend.contract,
        "client_version" => "0.1.0"
      },
      "model" => {
        "provider" => "anthropic",
        "requested" => "claude-sonnet-4-5-20250929",
        "resolved" => "claude-sonnet-4-5-20250929",
        "pinned" => true,
        "parameters" => { "effort" => "medium" }
      },
      "harness" => {
        "name" => "aeos-local-runner",
        "version" => "0.1.0",
        "prompt_template_digest" => nil,
        "tools" => [ "file_edit", "shell_test" ],
        "memory_mode" => "none",
        "experience_refs" => [],
        "skip_experience" => true,
        "standards_lock_digest" => agent_run.standards_lock_digest
      },
      "repository" => {
        "ref" => "github.com/aeos/example-repo",
        "revision" => "4f9a1c2",
        "dirty" => false
      },
      "environment" => {
        "os" => "linux",
        "arch" => "x86_64",
        "runtimes" => [ { "name" => "ruby", "version" => "3.4.13" } ],
        "container_image_digest" => nil
      },
      "budgets" => {
        "token_limit" => 50_000,
        "cost_limit" => "5",
        "currency" => "USD",
        "max_wall_clock_minutes" => 60,
        "max_retries" => 2
      },
      "usage" => usage || [
        { "kind" => "cost", "amount" => "0.42", "unit" => "USD", "measurement" => "actual", "source" => "provider_telemetry", "phase" => "inference" },
        { "kind" => "cost", "amount" => "0.15", "unit" => "USD", "measurement" => "estimated", "source" => "control_plane_estimate", "phase" => "validation", "rate_card_ref" => "rate-card-v1" },
        { "kind" => "input_tokens", "amount" => nil, "unit" => "tokens", "measurement" => "unknown", "source" => "runner_measurement", "phase" => "inference" }
      ],
      "research" => {
        "data_origin" => data_origin,
        "experiment_id" => nil,
        "condition" => nil,
        "track" => nil,
        "seed" => nil
      }
    }
  end

  def build_episode(enterprise:, company:, work_order:, author_run:, qa_run:, prediction:, data_origin: "production")
    doc = {
      "schema" => "aeos.experience-episode/v1",
      "id" => SecureRandom.uuid_v7,
      "recorded_at" => "2026-11-22T10:30:00Z",
      "data_origin" => data_origin,
      "governing_risk" => "medium",
      "scope" => {
        "enterprise_id" => enterprise.id,
        "company_id" => company.id,
        "company_key" => company.key,
        "project_key" => "member-reports",
        "work_order_id" => work_order.id,
        "repository" => {
          "ref" => "github.com/aeos/example-repo",
          "base_revision" => "4f9a1c2",
          "final_revision" => "9b3e7d1"
        }
      },
      "agents" => [
        { "handle" => author_run.agent.handle, "agent_id" => author_run.agent_id, "role_key" => "business-analyst", "participation" => "author" },
        { "handle" => qa_run.agent.handle, "agent_id" => qa_run.agent_id, "role_key" => "qa-engineer", "participation" => "reviewer" }
      ],
      "executions" => [
        {
          "execution_id" => author_run.id,
          "agent_handle" => author_run.agent.handle,
          "backend_key" => author_run.execution_backend.key,
          "model_resolved" => "claude-sonnet-4-5-20250929",
          "harness_version" => "0.1.0",
          "metadata_digest" => author_run.execution_metadata_digest
        },
        {
          "execution_id" => qa_run.id,
          "agent_handle" => qa_run.agent.handle,
          "backend_key" => qa_run.execution_backend.key,
          "model_resolved" => "claude-sonnet-4-5-20250929",
          "harness_version" => "0.1.0",
          "metadata_digest" => qa_run.execution_metadata_digest
        }
      ],
      "problem" => {
        "statement" => "Monthly activity export timed out on large accounts.",
        "requirement_refs" => [ "REQ-1", "AC-1" ],
        "constraints" => [ "No schema changes." ],
        "environment" => [ { "name" => "ruby", "version" => "3.4.13" } ]
      },
      "predictions" => [
        {
          "prediction_id" => prediction.prediction_id,
          "digest" => prediction.digest,
          "recorded_at" => prediction.payload["recorded_at"],
          "received_at" => prediction.received_at.utc.iso8601
        }
      ],
      "prediction_assessments" => [
        {
          "id" => "PA-1",
          "ref" => "#{prediction.prediction_id}#PE-1",
          "result" => "materialized",
          "regression_refs" => [],
          "evidence_refs" => [ "EV-2" ]
        }
      ],
      "timeline" => [
        {
          "id" => "S-1",
          "kind" => "action",
          "at" => "2026-11-22T09:05:00Z",
          "actor" => author_run.agent.handle,
          "execution_id" => author_run.id,
          "summary" => "Scoped query with date bounds.",
          "targets" => [ "app/queries/monthly_activity_query.rb" ],
          "patch_ref" => "artifact://wo/patch-1.diff",
          "evidence_refs" => [ "EV-1" ]
        },
        {
          "id" => "S-2",
          "kind" => "verification",
          "at" => "2026-11-22T10:10:00Z",
          "actor" => qa_run.agent.handle,
          "execution_id" => qa_run.id,
          "summary" => "Independent QA test suite passed on final revision.",
          "targets" => [],
          "patch_ref" => nil,
          "evidence_refs" => [ "EV-2" ]
        }
      ],
      "evidence" => [
        {
          "id" => "EV-1",
          "kind" => "diff",
          "ref" => "artifact://wo/patch-1.diff",
          "digest" => "sha256:6b5a0c37120e459c7f51a49b34521a1ddacb9b288013f115bf9426efdef08894",
          "command" => nil,
          "exit_code" => nil,
          "summary" => "Scoped query diff",
          "captured_at" => "2026-11-22T09:05:00Z",
          "produced_by" => { "type" => "tool", "execution_id" => author_run.id, "tool" => "git diff" }
        },
        {
          "id" => "EV-2",
          "kind" => "test_run",
          "ref" => "artifact://wo/qa-2.log",
          "digest" => "sha256:485d12e7b946cb2af8bae1dac47cc019e16e1ca34e6455acb67bbe6805439c5d",
          "command" => "bin/rails test",
          "exit_code" => 0,
          "summary" => "Full test suite passed under independent QA",
          "captured_at" => "2026-11-22T10:10:00Z",
          "produced_by" => { "type" => "tool", "execution_id" => qa_run.id, "tool" => "minitest" }
        }
      ],
      "relations" => [],
      "regressions" => [],
      "outcome" => {
        "status" => "accepted",
        "verification" => [
          { "criterion_ref" => "AC-1", "result" => "pass", "evidence_refs" => [ "EV-2" ] }
        ],
        "verified_by" => qa_run.agent.handle
      },
      "candidate_lessons" => [],
      "known_limitations" => [ "Single repository observation only." ],
      "usage" => [],
      "access" => { "classification" => "internal", "visibility" => "company", "shareable_across_companies" => false },
      "retention" => { "policy" => "experience-default-3y", "retain_until" => "2029-11-22", "legal_hold" => false },
      "redaction" => { "applied" => true, "redactor" => "aeos-redactor@0.1.0", "redacted_kinds" => [] },
      "provenance" => { "version" => 1, "recorded_by" => { "type" => "system", "id" => "runner-capture" }, "source" => "production run", "supersedes" => nil }
    }
    seal_document(doc)
  end

  def build_org_change_proposal(enterprise:, company: nil, key: "OCP-1", proposal_type: "temporary_specialist", state: "proposed", human_authorization_required: true)
    {
      "schema" => "aeos.organization-change-proposal/v1",
      "id" => SecureRandom.uuid_v7,
      "key" => key,
      "version" => 1,
      "enterprise_id" => enterprise.id,
      "company_id" => company&.id,
      "proposal_type" => proposal_type,
      "state" => state,
      "title" => "Add temporary PostgreSQL specialist for Software Co.",
      "problem" => "Three consecutive database Work Orders triggered query-plan regressions in review.",
      "capability_gap" => "PostgreSQL 18 composite-key query plan verification",
      "evidence_refs" => [
        { "kind" => "work_order", "id" => SecureRandom.uuid_v7, "digest" => nil, "summary" => "WO-0001 query plan review regression." }
      ],
      "alternatives_evaluated" => [
        { "step" => 1, "option" => "existing_agent", "feasible" => false, "reason" => "Current team lacks composite-index query plan diagnostics." },
        { "step" => 6, "option" => "temporary_specialist", "feasible" => true, "reason" => "30-day pilot unblocks reviews while distilling a permanent skill." }
      ],
      "duplication_assessment" => {
        "overlapping_capabilities" => [ "software.engineering" ],
        "overlapping_units" => [ "software.product" ],
        "duplication_risk" => "low",
        "rationale" => "Strictly limited to EXPLAIN plan reviews."
      },
      "cost_estimate" => {
        "currency" => "USD",
        "setup_cost" => "15",
        "monthly_operating_cost" => "120",
        "coordination_overhead" => "10"
      },
      "risks" => [
        { "description" => "Review queue bottleneck risk.", "severity" => "medium", "mitigation" => "Limit scope to medium/high risk schema changes." }
      ],
      "pilot_plan" => {
        "scope" => "Five medium/high risk migration Work Orders.",
        "duration_days" => 30,
        "max_budget" => "150",
        "currency" => "USD",
        "exit_criteria" => [ "Zero unpredicted query-plan regressions." ]
      },
      "evaluation_criteria" => [
        { "metric" => "rework_rate", "target" => "<= 10%", "measurement_method" => "Count rework_required transitions." }
      ],
      "reviews" => [],
      "human_authorization_required" => human_authorization_required,
      "rollback_plan" => {
        "trigger_conditions" => [ "Spend exceeds 150 USD." ],
        "steps" => [ "Retire temporary specialist assignment and preserve history." ],
        "preserves_history" => true
      },
      "retirement_plan" => {
        "reassessment_interval_days" => 30,
        "retirement_conditions" => [ "Pilot window ends without approved renewal." ],
        "responsibility_transfer_policy" => "Transfer open review items back to lead department.",
        "preserves_history" => true
      },
      "created_at" => "2026-11-22T09:00:00Z",
      "updated_at" => "2026-11-22T09:00:00Z"
    }
  end

  def build_experiment_manifest(experiment_id: "EXP-ADAPT-001", version: 1, locked_at: "2026-11-26T04:00:00Z")
    doc = {
      "schema" => "aeos.experiment-manifest/v1",
      "experiment_id" => experiment_id,
      "version" => version,
      "locked_at" => locked_at,
      "protocol_digest" => SAMPLE_LOCK_DIGEST,
      "track" => "adaptive_agent",
      "evaluation_mode" => "end_to_end_evolution",
      "research_question" => "Does consequence-aware experience improve regression retention across sequential maintenance tasks?",
      "hypotheses" => [
        { "id" => "H-1", "statement" => "Adaptive agents retain more passing acceptance tests across sequential edits.", "primary_metric" => "previous_test_retention", "direction" => "increase" }
      ],
      "conditions" => [
        { "key" => "fixed_rules", "label" => "Fixed Rules Baseline", "kind" => "baseline", "description" => "Agent harness with static governance rules and no experience retrieval.", "memory_mode" => "none", "safety_policies_enforced" => true },
        { "key" => "consequence_aware", "label" => "Consequence-Aware Treatment", "kind" => "treatment", "description" => "Agent harness with verified experience graph retrieval.", "memory_mode" => "consequence_aware", "safety_policies_enforced" => true }
      ],
      "model_config" => { "provider" => "anthropic", "model_id" => "claude-sonnet-4-5-20250929", "pinned" => true },
      "code_revision" => "1234567890abcdef1234567890abcdef12345678",
      "registry_digest" => SAMPLE_LOCK_DIGEST,
      "dataset" => { "name" => "aeos-ceb-v1", "version" => "0.1.0", "dev_task_ids" => [ "EVO-001" ], "held_out_task_ids" => [ "EVO-101", "EVO-102" ] },
      "budgets" => { "currency" => "USD", "cost_limit" => "100", "token_limit" => 500_000, "max_wall_clock_minutes" => 120 },
      "seeds" => [ 7, 19 ],
      "limitations" => [ "Evaluates full agent harnesses rather than isolated foundation model weights." ]
    }
    seal_document(doc)
  end
end
