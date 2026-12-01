module Capabilities
  # Capability transfer (ADR-0029): importing an aeos.capability-package/v1
  # document into recipient agents, deciding the transfer from the recipient's
  # own held-out assessment, and quarantine/rollback by a person.
  #
  # Import checks the schema, the digest, the content screen, the origin (a
  # package claiming this enterprise must be one exported here), the scope and
  # quarantine; authorization (manage rights on the recipient company, and on
  # the source company for a cross-company import) is checked by the caller
  # through Capabilities::TransferPolicy. Import never verifies anything: each
  # recipient gets a `candidate` skill with origin `transfer`.
  module Transfers
    MAX_RECIPIENTS = 200
    FINGERPRINT_FIELDS = %w[backend_key model tools standards_lock_digest domain].freeze

    Source = Data.define(:kind, :package, :document, :company) do
      def same_enterprise? = kind == "same_enterprise"
    end

    module_function

    # Validates a package document (or a stored package) and resolves its
    # source. Raises SkillManager::Error with problem codes.
    def resolve_source!(enterprise:, document: nil, package: nil)
      if package
        document = package.document
      elsif !document.is_a?(Hash)
        raise SkillManager.error("send package (an aeos.capability-package/v1 document) or package_record_id", "package.missing")
      end

      document = document.deep_stringify_keys
      begin
        document = Aeos::Contracts.validate!(Package::SCHEMA, document)
      rescue Aeos::Contracts::ValidationError => e
        raise SkillManager::Error.new("package rejected: #{e.message}", problems: [ "package.schema_invalid" ])
      end
      unless Package.digest_of(document) == document["digest"]
        raise SkillManager.error("package rejected: its digest does not match its canonical content (tampered or corrupted)", "package.digest_mismatch")
      end
      Array(document["lessons"]).each do |lesson|
        next if Aeos::CanonicalJson.digest(lesson["content"]) == lesson["content_digest"]

        raise SkillManager.error("package rejected: lesson #{lesson['lesson_key']} content does not match its content_digest", "package.digest_mismatch")
      end
      screened = ContentScreen.problems(document, "package")
      if screened.any?
        codes = screened.map { |code, _| code == "secret.detected" ? "package.secret_detected" : "package.private_data" }.uniq
        raise SkillManager::Error.new("package rejected: #{screened.map(&:last).join('; ')}", problems: codes)
      end

      if document.dig("provenance", "source_enterprise_id") == enterprise.id
        stored = package || Package.find_by(enterprise:, digest: document["digest"], origin: "exported")
        unless stored&.origin == "exported" && stored.digest == document["digest"]
          raise SkillManager.error("package claims this enterprise as its source but was never exported here", "package.unknown_origin")
        end
        Source.new(kind: "same_enterprise", package: stored, document:, company: stored.source_agent_skill.company)
      else
        unless document["scope"] == "portable"
          raise SkillManager.error("a package from another environment must be exported with scope portable (#{document['scope']})", "scope.not_portable")
        end
        # The digest is unkeyed, so a package exported here can be re-labelled as foreign and re-signed;
        # content this enterprise already holds is internal and never takes the external path (QA2-C2).
        if (evidence = internal_evidence(enterprise, document))
          raise SkillManager.error("package claims another environment as its source, but this enterprise already holds its #{evidence}; " \
                                   "import the package exported here (package_record_id) so its company authority and scope apply",
                                   "package.origin_mismatch")
        end
        stored = package || Package.find_by(enterprise:, digest: document["digest"])
        Source.new(kind: "external", package: stored, document:, company: nil)
      end
    end

    # What this enterprise already holds of a document that claims another
    # environment as its source, or nil: a package it exported with the same
    # package_id; lesson content it recorded (a lesson version digest, or the
    # content of a version of the same lesson key) or exported; or the skill,
    # assessments, assessment cases or evidence named in the provenance.
    def internal_evidence(enterprise, document)
      enterprise_id = enterprise.id
      exported = Package.where(enterprise_id:, origin: "exported")
      return "package #{document['package_id']}" if exported.exists?(package_id: uuids(document["package_id"]))

      lessons = Array(document["lessons"])
      if exported.carrying_lesson_content(Package.lesson_content_digests(document)).exists? ||
         Experience::LessonVersion.exists?(enterprise_id:, digest: lessons.filter_map { _1["source_digest"] }) ||
         recorded_lesson_content?(enterprise_id, lessons)
        return "lesson content"
      end

      provenance = document["provenance"] || {}
      case_ids = Array(document.dig("evaluation_suite", "cases")).map { _1["case_id"] }
      if AgentSkill.exists?(enterprise_id:, id: uuids(provenance["source_skill_id"])) ||
         Assessment.exists?(enterprise_id:, id: uuids(provenance["assessment_ids"])) ||
         AssessmentCase.exists?(enterprise_id:, id: uuids(case_ids)) ||
         Evidence.exists?(enterprise_id:, digest: Array(provenance["evidence_digests"]).map(&:to_s))
        return "provenance records"
      end
      nil
    end

    def recorded_lesson_content?(enterprise_id, lessons)
      keys = lessons.filter_map { _1["lesson_key"] }.uniq
      digests = lessons.filter_map { _1["content_digest"] }
      return false if keys.empty? || digests.empty?

      Experience::LessonVersion.joins(:lesson).where(enterprise_id:, experience_lessons: { key: keys }).find_each.any? do |version|
        digests.include?(Aeos::CanonicalJson.digest(PackageBuilder.lesson_content(version)))
      end
    end

    def uuids(values) = Array(values).map(&:to_s).grep(SkillFacts::UUID_FORMAT)

    # recipients: active agents (already visible to and managed by the caller)
    # in recipient_company.
    #
    # Every eligible recipient is evaluated for compatibility (ADR-0034) before
    # anything is written: an incompatible recipient is skipped, and when no
    # eligible recipient is compatible the import is refused
    # (`compatibility.incompatible`).
    def import!(source:, recipients:, recipient_company:, principal:, reason: nil)
      raise SkillManager.error("only a person imports a capability package", "import.not_human") unless principal.human?

      document = source.document
      reference = check_import!(source:, recipients:, recipient_company:)
      enterprise = recipient_company.enterprise
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)

      AgentSkill.transaction do
        evaluations = evaluate_recipients(source:, recipients:, recipient_company:, reference:)
        refuse_incompatible!(evaluations)
        package = source.package || Package.create!(
          enterprise:, package_id: document["package_id"], digest: document["digest"], origin: "imported", scope: document["scope"],
          skill_key: document.dig("skill", "key"), document:, created_by_principal: principal, created_at: now
        )
        skipped = []
        transfers = []
        evaluations.each do |entry|
          if entry["skip_reason"]
            skipped << skipped_entry(entry)
          else
            transfers << create_transfer!(package:, source:, agent: entry["agent"], recipient_company:, reference:, compatibility: entry["compatibility"],
                                          principal:, actor:, now:, reason:)
          end
        end
        raise SkillManager.error("no recipient is eligible: #{skipped.map { "#{_1['agent_handle']} (#{_1['reason']})" }.join(', ')}", "import.no_eligible_recipients") if transfers.empty?

        [ package, transfers, skipped ]
      end
    rescue ActiveRecord::RecordNotUnique
      # A concurrent import stored the same package or gave a recipient the same skill first; nothing was recorded.
      raise SkillManager.error("a concurrent import of this package or skill was recorded first; nothing was imported, retry to see the current state",
                               "import.conflict")
    end

    # Dry run of an import (ADR-0034): the same checks as import! and each
    # recipient's compatibility, with nothing written. Returns the evaluations
    # ({ "agent", "skip_reason", "compatibility", "outcome" }).
    def dry_run(source:, recipients:, recipient_company:)
      reference = check_import!(source:, recipients:, recipient_company:)
      evaluate_recipients(source:, recipients:, recipient_company:, reference:)
    end

    # Scope, quarantine and recipient-count checks shared by import! and
    # dry_run; returns the resolved skill reference.
    def check_import!(source:, recipients:, recipient_company:)
      document = source.document
      check_scope!(source, recipients, recipient_company)
      if Transfer.quarantined_for?(enterprise_id: recipient_company.enterprise_id, company_id: recipient_company.id, document:)
        raise SkillManager.error("package #{document['package_id']} (or a package sharing its digest or lesson content) is quarantined for #{recipient_company.key}",
                                 "package.quarantined")
      end
      if recipients.size > MAX_RECIPIENTS
        raise SkillManager.error("at most #{MAX_RECIPIENTS} recipients per import", "import.too_many_recipients")
      end

      resolve_reference!(recipient_company.enterprise, document["skill"])
    end

    # Per recipient (by handle): why it is skipped, or its compatibility and
    # what an import would do with it.
    def evaluate_recipients(source:, recipients:, recipient_company:, reference:)
      recipients.sort_by(&:handle).map do |agent|
        if (why = skip_reason(agent, source, reference[:key]))
          next { "agent" => agent, "skip_reason" => why, "compatibility" => nil, "outcome" => "skipped" }
        end

        compatibility = evaluate_compatibility(document: source.document, agent:, company: recipient_company, reference:)
        outcome = case compatibility["class"]
        when "incompatible" then "refused"
        when "cross_technology" then "import_as_cross_technology_candidate"
        else "import_as_candidate"
        end
        { "agent" => agent, "skip_reason" => compatibility["class"] == "incompatible" ? "incompatible" : nil, "compatibility" => compatibility, "outcome" => outcome }
      end
    end

    # Refused when recipients were evaluated and every one of them is incompatible.
    def refuse_incompatible!(evaluations)
      evaluated = evaluations.reject { _1["compatibility"].nil? }
      return if evaluated.empty? || evaluated.any? { _1["compatibility"]["class"] != "incompatible" }

      codes = evaluated.flat_map { |entry| entry["compatibility"]["reasons"].select { _1["effect"] == "incompatible" }.map { _1["code"] } }.uniq.sort
      raise SkillManager::Error.new(
        "the package is incompatible with #{evaluated.map { _1['agent'].handle }.join(', ')}: #{codes.join(', ')}",
        problems: [ "compatibility.incompatible" ], details: { "compatibility_reasons" => codes }
      )
    end

    def skipped_entry(entry)
      skipped = { "agent_handle" => entry["agent"].handle, "reason" => entry["skip_reason"] }
      if entry["skip_reason"] == "incompatible"
        skipped["compatibility_reasons"] = entry["compatibility"]["reasons"].select { _1["effect"] == "incompatible" }.map { _1["code"] }.uniq.sort
      end
      skipped
    end

    # The package content a recipient may receive as data (ADR-0034): the
    # document without the content its transfer withholds. Nothing is withheld
    # unless the transfer is cross-technology.
    def recipient_context(transfer)
      document = transfer.package.document
      pointers = Array(transfer.compatibility["withheld"]).map { _1["pointer"] }
      lessons = Array(document["lessons"]).each_with_index.reject { |_, index| pointers.include?("/lessons/#{index}") }.map(&:first)
      refs = Array(document.dig("required_standards", "registry_refs")).each_with_index
                                                                       .reject { |_, index| pointers.include?("/required_standards/registry_refs/#{index}") }.map(&:first)
      runtimes = Array(document.dig("dependencies", "runtimes")).each_with_index.reject { |_, index| pointers.include?("/dependencies/runtimes/#{index}") }.map(&:first)
      locks = pointers.include?("/required_standards/standards_lock_digests") ? [] : Array(document.dig("required_standards", "standards_lock_digests"))
      {
        "authority" => "data_only",
        "lessons" => lessons,
        "required_standards" => { "standards_lock_digests" => locks, "registry_refs" => refs },
        "dependencies" => document["dependencies"].merge("runtimes" => runtimes),
        "withheld" => Array(transfer.compatibility["withheld"])
      }
    end

    def check_scope!(source, recipients, recipient_company)
      provenance = source.document["provenance"]
      case source.document["scope"]
      when "agent"
        raise SkillManager.error("an agent-scoped package is not transferable", "scope.not_transferable")
      when "department"
        unless source.same_enterprise? && recipients.all? { holds_position_in_unit?(_1, provenance["source_department_key"]) }
          raise SkillManager.error("a department-scoped package goes only to agents of #{provenance['source_department_key'] || 'its department'}", "scope.department_mismatch")
        end
      when "company"
        unless source.same_enterprise? && source.company.id == recipient_company.id
          raise SkillManager.error("a company-scoped package stays in #{provenance['source_company_key']}", "scope.company_mismatch")
        end
      end
    end

    def holds_position_in_unit?(agent, unit_key)
      return false if unit_key.blank?

      Workforce::PositionAssignment.current.where(enterprise_id: agent.enterprise_id, agent_id: agent.id)
                                   .joins(position: :org_unit).where(org_units: { key: unit_key }).exists?
    end

    def resolve_reference!(enterprise, skill)
      reference = SkillManager.resolve_skill_key!(enterprise, skill["key"])
      if (skill["source"] == "registry_skill") != (reference[:source] == "registry_skill")
        raise SkillManager.error("#{skill['key']} is a #{skill['source']} in the package but a #{reference[:source]} here", "skill.unknown_key")
      end
      reference
    end

    def skip_reason(agent, source, key)
      return "agent_inactive" unless agent.status_active?
      return "source_agent" if source.same_enterprise? && source.package.source_agent_skill&.agent_id == agent.id
      return "already_holds_skill" if AgentSkill.where(enterprise_id: agent.enterprise_id, agent_id: agent.id, skill_key: key).live.exists?

      nil
    end

    def create_transfer!(package:, source:, agent:, recipient_company:, reference:, compatibility:, principal:, actor:, now:, reason:)
      document = source.document
      klass = compatibility.fetch("class")
      status_reason = reason.presence || "imported from package #{document['digest']}"
      status_reason = "#{status_reason} (#{klass.tr('_', ' ')})"
      skill = AgentSkill.create!(
        enterprise_id: agent.enterprise_id, agent:, company: recipient_company, skill_key: reference[:key], skill_source: reference[:source],
        registry_item_version: reference[:registry_item_version], capability: reference[:capability], status: "candidate", origin: "transfer",
        opened_by_principal: principal, status_reason:
      )
      transfer = Transfer.create!(
        enterprise_id: agent.enterprise_id, package:, package_digest: document["digest"], recipient_agent: agent, recipient_company:,
        recipient_skill: skill, source_kind: source.kind, source_company: source.company, scope: document["scope"], status: "pending_assessment",
        compatibility:, compatibility_class: klass, imported_by_principal: principal,
        cost: { "source_practice" => document.dig("provenance", "practice_cost"), "recipient_assessment" => "unknown" }
      )
      SkillEvent.record!(skill:, event_type: "opened", actor:, occurred_at: now, to_status: "candidate", reason: status_reason,
                         data: { "transfer_id" => transfer.id, "package_digest" => transfer.package_digest })
      SkillEvent.record!(skill:, event_type: "transfer_imported", actor:, occurred_at: now,
                         data: { "transfer_id" => transfer.id, "source_kind" => transfer.source_kind, "scope" => transfer.scope,
                                 "compatible" => compatibility["compatible"], "compatibility_class" => klass,
                                 "compatibility_reasons" => compatibility["reasons"].map { _1["code"] }.uniq,
                                 "withheld" => compatibility["withheld"].map { _1["pointer"] } })
      SkillManager.changed!(skill, from: nil, to: "candidate", reason: status_reason, actor:, principal:, now:,
                                   audit_action: "capabilities.transfer_imported",
                                   audit_data: { transfer_id: transfer.id, package_digest: transfer.package_digest, source_kind: transfer.source_kind,
                                                 compatibility_class: klass })
      publish!(transfer, actor:, from: nil, action: "imported")
      transfer
    end

    # The compatibility of a package with one recipient (ADR-0034): the
    # deterministic class and reasons of Aeos::CapabilityGates.classify_compatibility
    # over recorded facts, plus the environment differences against the
    # recipient's most recent production run (ADR-0029). Recorded on the transfer.
    def evaluate_compatibility(document:, agent:, company:, reference:)
      facts = SkillFacts.compatibility_facts(document:, agent:, company:, reference:)
      environment_differences(document, agent, company, reference).merge(Aeos::CapabilityGates.classify_compatibility(facts))
    end

    # Compares the environments the package was verified under with the
    # recipient's own most recent production run. Differences are recorded,
    # never resolved: the recipient assessment decides.
    def environment_differences(document, agent, company, reference)
      environments = Array(document.dig("compatibility", "environments"))
      run = Execution::AgentRun.where(enterprise_id: agent.enterprise_id, agent_id: agent.id, company_id: company.id, status: "completed")
                               .includes(:execution_backend, :company).order(created_at: :desc).limit(20).find { SkillFacts.data_origin(_1) == "production" }
      recipient = run && SkillFacts.fingerprint(run)
      differences = []
      if recipient
        FINGERPRINT_FIELDS.each do |field|
          values = environments.map { _1[field] }.uniq
          next if values.include?(recipient[field])

          differences << { "field" => field, "package_values" => values, "recipient_value" => recipient[field] }
        end
      else
        differences << { "field" => "environment", "package_values" => [], "recipient_value" => nil, "note" => "no completed production run of the recipient in #{company.key}" }
      end
      skill = document["skill"]
      if skill["source"] == "registry_skill" && skill["registry_digest"] != reference[:registry_item_version]&.digest
        differences << { "field" => "registry_skill", "package_values" => [ "#{skill['version']} #{skill['registry_digest']}" ],
                         "recipient_value" => "#{reference[:registry_item_version]&.version} #{reference[:registry_item_version]&.digest}" }
      end
      { "compatible" => differences.empty?, "recipient_environment" => recipient, "differences" => differences }
    end

    # Called by SkillManager.assess! with the skill already at its assessment
    # status: a pass recognizes the transfer; a failure rejects it, records a
    # negative transfer and revokes the candidate skill.
    def decide!(transfer:, assessment:, actor:, principal:, now:, from_status:)
      skill = transfer.recipient_skill
      cost = transfer.cost.merge("recipient_assessment" => assessment.cost)
      if assessment.passed
        transfer.update!(status: "recognized", decided_at: now, cost:)
        to = skill.status
      else
        transfer.update!(status: "rejected", decided_at: now, negative_transfer: true, cost:)
        skill.update!(status: "revoked", status_reason: "transfer rejected: the recipient failed its held-out assessment")
        to = "revoked"
      end
      SkillEvent.record!(skill:, event_type: "transfer_decided", actor:, occurred_at: now, from_status:, to_status: to, reason: skill.status_reason,
                         data: { "transfer_id" => transfer.id, "assessment_id" => assessment.id, "status" => transfer.status,
                                 "negative_transfer" => transfer.negative_transfer })
      SkillManager.changed!(skill, from: from_status, to:, reason: skill.status_reason, actor:, principal:, now:,
                                   audit_action: "capabilities.transfer_decided",
                                   audit_data: { transfer_id: transfer.id, assessment_id: assessment.id, status: transfer.status,
                                                 negative_transfer: transfer.negative_transfer })
      publish!(transfer, actor:, from: "pending_assessment", action: transfer.status)
      transfer
    end

    def quarantine!(transfer:, principal:, reason:)
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      Transfer.transaction do
        transfer.lock!
        raise SkillManager.error("only a person quarantines a package", "transfer.not_human") unless principal.human?
        raise SkillManager.error("a quarantine needs a reason", "transfer.reason_required") if reason.to_s.strip.empty?
        raise SkillManager.error("the package is already quarantined for this transfer", "transfer.already_quarantined") if transfer.quarantined?
        raise SkillManager.error("a rolled-back transfer cannot be quarantined", "transfer.rolled_back") if transfer.status_rolled_back?

        transfer.update!(quarantined_at: now, quarantined_by_principal: principal, quarantine_reason: reason.to_s.strip.first(2000))
        skill = transfer.recipient_skill.lock!
        from = skill.status
        if Aeos::CapabilityGates::MONITORED_STATUSES.include?(from)
          skill.update!(status: "suspended", status_reason: "package quarantined: #{transfer.quarantine_reason}")
        end
        SkillEvent.record!(skill:, event_type: "transfer_quarantined", actor:, occurred_at: now, from_status: from, to_status: skill.status,
                           reason: transfer.quarantine_reason, data: { "transfer_id" => transfer.id, "package_digest" => transfer.package_digest })
        if from != skill.status
          SkillManager.changed!(skill, from:, to: skill.status, reason: skill.status_reason, actor:, principal:, now:, audit_action: nil)
        end
        SkillManager.audit!(skill, "capabilities.transfer_quarantined", actor, now, transfer_id: transfer.id, package_digest: transfer.package_digest,
                                                                                   company_id: transfer.recipient_company_id)
        publish!(transfer, actor:, from: transfer.status, action: "quarantined")
        transfer
      end
    end

    def rollback!(transfer:, principal:, reason:)
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      Transfer.transaction do
        transfer.lock!
        raise SkillManager.error("only a person rolls back a transfer", "transfer.not_human") unless principal.human?
        raise SkillManager.error("a rollback needs a reason", "transfer.reason_required") if reason.to_s.strip.empty?
        unless transfer.status_pending_assessment? || transfer.status_recognized?
          raise SkillManager.error("a #{transfer.status} transfer has nothing to roll back", "transfer.not_rollbackable")
        end

        from_transfer = transfer.status
        transfer.update!(status: "rolled_back", rolled_back_at: now, rolled_back_by_principal: principal,
                         negative_transfer: transfer.negative_transfer || transfer.regressed_at.present?)
        skill = transfer.recipient_skill.lock!
        from = skill.status
        text = "transfer rolled back: #{reason.to_s.strip}".first(2000)
        SkillEvent.record!(skill:, event_type: "transfer_rolled_back", actor:, occurred_at: now, from_status: from, to_status: "revoked", reason: text,
                           data: { "transfer_id" => transfer.id })
        if skill.status_revoked?
          SkillManager.audit!(skill, "capabilities.transfer_rolled_back", actor, now, transfer_id: transfer.id, from_status: from, to_status: from)
        else
          skill.update!(status: "revoked", status_reason: text)
          SkillManager.changed!(skill, from:, to: "revoked", reason: text, actor:, principal:, now:, audit_action: "capabilities.transfer_rolled_back",
                                       audit_data: { transfer_id: transfer.id })
        end
        publish!(transfer, actor:, from: from_transfer, action: "rolled_back")
        transfer
      end
    end

    def publish!(transfer, actor:, from:, action:)
      Governance::Events.publish!(
        event_type: "capability_transfer.state_changed", enterprise: transfer.enterprise, subject: transfer, actor:,
        company_id: transfer.recipient_company_id,
        data: { transfer_id: transfer.id, package_digest: transfer.package_digest, recipient_agent_id: transfer.recipient_agent_id,
                recipient_skill_id: transfer.recipient_skill_id, from_status: from, to_status: transfer.status, action:,
                negative_transfer: transfer.negative_transfer, quarantined: transfer.quarantined?,
                compatibility_class: transfer.compatibility_class, quarantine_recommended: transfer.quarantine_recommended? }
      )
    end
  end
end
