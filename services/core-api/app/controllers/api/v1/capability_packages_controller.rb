module Api
  module V1
    # Capability packages (ADR-0029): export from a verified or operational
    # skill, and import into recipient agents as candidate skills.
    class CapabilityPackagesController < BaseController
      TRANSFER_INCLUDES = [ :package, :recipient_agent, :recipient_company, :recipient_skill, :source_company ].freeze

      rescue_from ::Capabilities::SkillManager::Error do |error|
        render_problem(:unprocessable_content, "capability-rejected", "Capability operation rejected",
                       detail: error.message, errors: error.errors)
      end

      def show
        package = policy_scope(::Capabilities::Package).find(params[:id])
        authorize package
        render json: { data: CapabilitiesSerializer.package(package) }
      end

      # Export.
      def create
        body = json_body
        skill = policy_scope(::Capabilities::AgentSkill).includes(AgentSkillsController::SKILL_INCLUDES).find(body["skill_id"].to_s)
        authorize skill, :export?
        package = ::Capabilities::PackageBuilder.export!(skill:, principal: current_principal, scope: body["scope"])
        render json: { data: CapabilitiesSerializer.package(package) }, status: :created
      end

      def import
        authorize ::Capabilities::Package, :import?
        body = json_body
        source, company, recipients = import_request(body, :create?)

        package, transfers, skipped = ::Capabilities::Transfers.import!(source:, recipients:, recipient_company: company,
                                                                        principal: current_principal, reason: body["reason"])
        transfers = ::Capabilities::Transfer.includes(TRANSFER_INCLUDES).where(id: transfers.map(&:id)).order(:created_at, :id)
        render json: { data: { package: CapabilitiesSerializer.package(package), transfers: transfers.map { CapabilitiesSerializer.transfer(_1) },
                               skipped: } }, status: :created
      end

      # Dry run of an import (ADR-0034): the same request, checks and authority
      # as an import; returns each recipient's compatibility and writes nothing.
      def compatibility
        authorize ::Capabilities::Package, :import?
        source, company, recipients = import_request(json_body, :evaluate?)
        evaluations = ::Capabilities::Transfers.dry_run(source:, recipients:, recipient_company: company)
        render json: { data: CapabilitiesSerializer.compatibility_dry_run(source, company, evaluations) }
      end

      private

      # The package source and recipients of an import or dry-run request,
      # authorized for the caller.
      def import_request(body, permission)
        enterprise = current_principal.enterprise
        stored = body["package_record_id"].present? ? policy_scope(::Capabilities::Package).find(body["package_record_id"].to_s) : nil
        source = ::Capabilities::Transfers.resolve_source!(enterprise:, document: body["package"], package: stored)
        # A package from a company the caller cannot see is not found (existence is not revealed).
        raise ActiveRecord::RecordNotFound if source.same_enterprise? && !visibility.company?(source.company)

        company, recipients = recipients_for(body["recipient"])
        authorize ::Capabilities::Transfer.new(enterprise:, recipient_company: company, source_company: source.company), permission
        [ source, company, recipients ]
      end

      # Exactly one of agent_handle, org_unit_key or company_key; recipients
      # are active agents with a current position in the recipient company.
      def recipients_for(recipient)
        recipient = recipient.is_a?(Hash) ? recipient.slice("agent_handle", "org_unit_key", "company_key") : {}
        selectors = recipient.slice("agent_handle", "org_unit_key").compact_blank
        selectors["company_key"] = recipient["company_key"] if recipient["company_key"].present? && selectors.empty?
        unless selectors.size == 1
          raise ::Capabilities::SkillManager.error("recipient must name exactly one of agent_handle, org_unit_key or company_key", "import.recipient_invalid")
        end

        enterprise = current_principal.enterprise
        if recipient["agent_handle"].present?
          agent = policy_scope(Workforce::Agent).find_by(handle: recipient["agent_handle"].to_s)
          raise ::Capabilities::SkillManager.error("unknown agent #{recipient['agent_handle']}", "import.recipient_not_found") unless agent

          company = if recipient["company_key"].present?
            visibility.companies.find_by(key: recipient["company_key"].to_s)
          else
            agent.primary_position&.org_unit&.company
          end
          unless company && agent.current_company_ids.include?(company.id)
            raise ::Capabilities::SkillManager.error("#{agent.handle} holds no position in that company", "import.recipient_not_found")
          end
          [ company, [ agent ] ]
        elsif recipient["org_unit_key"].present?
          unit = Organizations::OrgUnit.find_by(enterprise:, key: recipient["org_unit_key"].to_s)
          raise ::Capabilities::SkillManager.error("unknown org unit #{recipient['org_unit_key']}", "import.recipient_not_found") unless unit && visibility.company?(unit.company)

          [ unit.company, agents_where(org_units: { id: unit.id }) ]
        else
          company = visibility.companies.find_by(key: recipient["company_key"].to_s)
          raise ::Capabilities::SkillManager.error("unknown company #{recipient['company_key']}", "import.recipient_not_found") unless company

          [ company, agents_where(org_units: { company_id: company.id }) ]
        end
      end

      def agents_where(condition)
        Workforce::Agent.where(enterprise: current_principal.enterprise, status: "active")
                        .where(id: Workforce::PositionAssignment.current.joins(position: :org_unit).where(condition).select(:agent_id))
                        .order(:handle).limit(::Capabilities::Transfers::MAX_RECIPIENTS + 1).to_a
      end
    end
  end
end
