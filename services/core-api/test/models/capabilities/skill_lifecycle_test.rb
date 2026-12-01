require "test_helper"

module Capabilities
  # Model-level lifecycle of evidence-backed agent skills (ADR-0029).
  class SkillLifecycleTest < ActiveSupport::TestCase
    include CapabilityHelpers

    setup do
      @enterprise = build_small_enterprise
      import_registry_snapshot(@enterprise)
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @assessor = create_human(@enterprise, email: "assessor@example.test", grants: [ [ :company_manager, "software" ] ])
      @learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
    end

    def open_skill(practice, key: "impact-analysis", principal: @admin)
      SkillManager.open_from_practice!(agent: @learner, skill_key: key, work_order: practice.work_order, principal:)
    end

    def held_out(**options)
      held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin, **options)
    end

    test "practice opens an unassessed candidate; a passing independent assessment verifies it and versions the profile" do
      practice = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
      skill = open_skill(practice)

      assert skill.status_candidate?
      assert skill.origin_practice?
      assert_equal "unassessed", skill.proficiency["level"]
      assert_equal %w[agent_run practice_work_order], skill.evidence.map(&:kind).sort
      assert(skill.evidence.all? { _1.digest == Aeos::CanonicalJson.digest(_1.facts) })
      first = Profile.latest(@learner)
      assert_equal 1, first.version
      assert_equal "candidate", first.snapshot.dig("skills", 0, "status")

      cases = [ held_out, held_out ]
      assessment = SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: cases.map(&:key))
      assert assessment.passed
      assert_equal [ 2, 2, 0 ], [ assessment.case_count, assessment.passed_case_count, assessment.regression_count ]
      skill.reload
      assert skill.status_verified?
      assert_equal @assessor.id, skill.verified_by_principal_id
      assert_equal "demonstrated", skill.proficiency["level"]
      assert_equal [ { "backend_key" => "deterministic-local-runner", "model" => "anthropic/claude-sonnet-4-5-20250929",
                       "tools" => %w[file_edit shell_test], "standards_lock_digest" => AeosContractFixtures::SAMPLE_LOCK_DIGEST,
                       "domain" => @software.category } ], assessment.environment_fingerprints
      assert_kind_of Array, assessment.cost, "recorded usage is summed, not reported as unknown"

      second = Profile.latest(@learner)
      assert_equal 2, second.version
      assert_equal "verified", second.snapshot.dig("skills", 0, "status")
      assert_equal [ assessment.id ], second.snapshot.dig("skills", 0, "assessment_ids")
      assert_equal %w[opened assessed], skill.events.map(&:event_type)
      assert_equal 2, Governance::OutboxEvent.where(event_type: "agent_skill.status_changed").count
      assert_equal 1, Governance::OutboxEvent.where(event_type: "capability_assessment.recorded").count
    end

    test "profile version digests are canonical, stable and append-only" do
      Governance::AppendOnlyGuard.install!
      skill = open_skill(accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin))
      SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: [ held_out.key ])
      versions = ProfileVersion.where(agent: @learner).order(:version).to_a
      assert_equal [ 1, 2 ], versions.map(&:version)
      versions.each do |version|
        assert_equal version.digest, Aeos::CanonicalJson.digest(version.snapshot)
        assert_equal version.snapshot, Aeos::Contracts.validate!(ProfileVersion::SCHEMA, version.snapshot)
      end
      rebuilt = Profile.snapshot(@learner, version: 2, reason: versions.last.reason)
      assert_equal versions.last.digest, Aeos::CanonicalJson.digest(rebuilt), "the same content always yields the same digest"

      [ -> { ProfileVersion.where(id: versions.first.id).update_all(reason: "tampered") },
        -> { ProfileVersion.where(id: versions.first.id).delete_all },
        -> { Evidence.where(agent_skill_id: skill.id).delete_all },
        -> { Assessment.where(agent_skill_id: skill.id).update_all(passed: false) },
        -> { SkillEvent.where(agent_skill_id: skill.id).delete_all } ].each do |mutation|
        error = assert_raises(ActiveRecord::StatementInvalid) { ActiveRecord::Base.transaction(requires_new: true) { mutation.call } }
        assert_match(/append-only history/, error.message)
      end
      assert_raises(ActiveRecord::ReadOnlyRecord) { versions.first.update!(reason: "tampered") }
    end

    test "synthetic_fixture practice runs are ignored and never open a skill on their own" do
      mixed = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin, runs: %w[production synthetic_fixture])
      skill = open_skill(mixed)
      runs = skill.evidence.select { _1.kind == "agent_run" }
      assert_equal 1, runs.size
      assert_equal "production", runs.first.facts["data_origin"]
      assert_equal 1, skill.events.first.data["ignored_non_production_runs"].size

      synthetic_only = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin, runs: %w[synthetic_fixture])
      error = assert_raises(SkillManager::Error) { open_skill(synthetic_only, key: "requirements-analysis") }
      assert_equal [ "skill.no_practice_evidence" ], error.problems

      assert_raises(ActiveRecord::StatementInvalid) do
        Evidence.transaction(requires_new: true) do
          Evidence.new(enterprise: @enterprise, agent_skill: skill, kind: "agent_run", purpose: "practice", data_origin: "synthetic_fixture",
                       facts: { "x" => 1 }, digest: Aeos::CanonicalJson.digest({ "x" => 1 }), recorded_at: Time.current, created_at: Time.current)
                .save!(validate: false)
        end
      end
    end

    test "a regression in operational evidence suspends a verified skill" do
      skill = open_skill(accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin))
      SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: [ held_out.key ])
      SkillManager.transition!(skill: skill.reload, to_status: "operational", principal: @admin)

      clean = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, author_handle: @learner.handle)
      evidence, = SkillManager.record_evidence!(skill: skill.reload, principal: @manager, kind: "outcome", agent_run_id: clean.author_run.id, episode_id: clean.episode.id)
      assert_equal "outcome", evidence.kind
      assert skill.reload.status_operational?

      regressed = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, author_handle: @learner.handle, regression: true)
      evidence, = SkillManager.record_evidence!(skill:, principal: @manager, kind: "outcome", agent_run_id: regressed.author_run.id, episode_id: regressed.episode.id)
      assert_equal [ "regression", 1 ], [ evidence.kind, evidence.regression_count ]
      skill.reload
      assert skill.status_suspended?
      assert_equal "suspended", Profile.latest(@learner).snapshot.dig("skills", 0, "status")

      error = assert_raises(SkillManager::Error) do
        SkillManager.record_evidence!(skill:, principal: @manager, kind: "outcome", agent_run_id: regressed.author_run.id, episode_id: regressed.episode.id)
      end
      assert_equal [ "evidence.already_recorded" ], error.problems
    end

    test "tenant-owned capability tables reject cross-tenant references in the database" do
      skill = open_skill(accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin))
      other = import_blueprint(modified_blueprint { _1.fetch("enterprise")["key"] = "other" }).blueprint_import.enterprise
      foreign_principal = create_human(other, email: "other@example.test")
      assert_raises(ActiveRecord::InvalidForeignKey) do
        SkillEvent.transaction(requires_new: true) do
          SkillEvent.new(enterprise_id: other.id, agent_skill_id: skill.id, event_type: "opened", actor_type: "human",
                         actor_principal_id: foreign_principal.id, occurred_at: Time.current, created_at: Time.current).save!(validate: false)
        end
      end
      refute SkillEvent.new(enterprise_id: other.id, agent_skill: skill, event_type: "opened", actor_type: "human", occurred_at: Time.current).valid?
    end
  end
end
