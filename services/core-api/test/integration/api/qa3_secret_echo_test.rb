require "test_helper"

module Api
  # QA3 (independent AI review of the v5 branch at fe71faf): the shared secret
  # scan (Aeos::ExperienceInvariants.scan_secrets) builds its problem messages
  # from JSON pointers, and the pointer of an object *member name* is the
  # member name itself ("…/<name>#key"). When the member name is the
  # credential, the 422 `detail` returns the credential verbatim to the caller
  # (and to whatever logs the problem, e.g. the worker's "Candidate lesson
  # refused" warning). Capabilities::ContentScreen documents "with JSON
  # pointers, never the matched value"; STD-GEN-001/STD-OPS-001 forbid
  # secrets in logs and events. These tests fail on fe71faf.
  class Qa3SecretEchoTest < ActionDispatch::IntegrationTest
    include CapabilityHelpers

    SECRET = "sk-ant-api03-#{'Q3' * 14}".freeze

    setup do
      @enterprise = build_small_enterprise
      import_registry_snapshot(@enterprise)
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @assessor = create_human(@enterprise, email: "assessor@example.test", grants: [ [ :company_manager, "software" ] ])
      @worker = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "workflow-worker")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @worker, role: "company_manager", company: @software)
      @learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
    end

    # QA3-S1 (medium): POST /api/v1/experience/lessons with a credential used as
    # a member name of `applicability` is refused (correct), but the problem
    # detail echoes the credential.
    test "QA3-S1 a refused lesson does not echo a credential used as a member name in the 422 detail" do
      source = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker)
      body = {
        company_key: "software", source_episode_ids: [ source.episode.id ], key: "qa3-secret-member", distillation_level: "L1",
        evidence_level: "supported", title: "Rotate credentials", mechanism: "A leaked key was found in a fixture.",
        applicability: { technologies: [], conditions: [], not_applicable_when: [], SECRET => "fixture" }
      }
      post "/api/v1/experience/lessons", params: body, headers: token_for(@manager), as: :json
      assert_response :unprocessable_content
      assert_not_includes response.body, SECRET, "the 422 problem document returns the credential: #{json['detail']}"
    end

    # QA3-S2 (medium): the capability package import screen (ADR-0029) refuses a
    # lesson whose content carries a credential as a member name (QA2-C5) — and
    # returns that credential in `detail` ("package rejected: …/<secret>#key looks like …").
    test "QA3-S2 a refused capability package does not echo a credential used as a member name in the 422 detail" do
      practice = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
      skill = Capabilities::SkillManager.open_from_practice!(agent: @learner, skill_key: "impact-analysis", work_order: practice.work_order, principal: @admin)
      case_order = held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin)
      Capabilities::SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: [ case_order.key ])
      post "/api/v1/capability_packages", params: { skill_id: skill.id, scope: "portable" }, headers: token_for(@assessor), as: :json
      assert_response :created
      document = json.dig("data", "document")

      content = { "title" => "Rounding", "mechanism" => "Round each line.", "applicability" => { "nested" => { SECRET => true } },
                  "limitations" => [], "recommendation" => nil }
      lesson = { "lesson_key" => "invoice-rounding", "version" => 1, "distillation_level" => "L1", "status_at_export" => "verified",
                 "source_digest" => "sha256:#{'1' * 64}", "authority" => "data_only", "content" => content,
                 "content_digest" => Aeos::CanonicalJson.digest(content) }
      carrying = document.merge("lessons" => [ lesson ]).except("digest")
      carrying["provenance"] = carrying["provenance"].merge("source_enterprise_id" => SecureRandom.uuid_v7)
      carrying["digest"] = Capabilities::Package.digest_of(carrying)

      post "/api/v1/capability_packages/import", params: { package: carrying, recipient: { agent_handle: "software.qa.qa-engineer" } },
                                                 headers: token_for(@admin), as: :json
      assert_response :unprocessable_content
      assert_equal [ "package.secret_detected" ], json.dig("errors", "problems")
      assert_not_includes response.body, SECRET, "the 422 problem document returns the credential: #{json['detail']}"
    end
  end
end
