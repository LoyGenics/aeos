module Evolution
  # Manages creation and lifecycle transitions of OrganizationChangeProposals,
  # creating linked Governance::Approvals, enforcing explicit human
  # authorization for subsidiary creation, recording immutable
  # Organizations::ChangeEvent rows, and publishing integration events.
  module ProposalManager
    class Error < StandardError; end

    module_function

    def create!(enterprise:, payload:, actor:, principal:)
      normalized = Aeos::Contracts.validate!("organization/organization-change-proposal.v1.schema.json", payload)
      unless normalized["enterprise_id"] == enterprise.id
        raise Error, "proposal enterprise_id must match the current enterprise"
      end

      company = nil
      if normalized["company_id"].present?
        company = Organizations::Company.find_by(enterprise:, id: normalized["company_id"])
        raise Error, "proposal company_id not found in enterprise" unless company
      end

      if normalized["proposal_type"] == "subsidiary_create" && normalized["human_authorization_required"] != true
        raise Error, "subsidiary_create proposals require human_authorization_required = true"
      end

      interventions = Interventions.list(normalized)
      begin
        Interventions.validate_for_type!(normalized["proposal_type"], interventions)
      rescue Interventions::Invalid => error
        raise Error, error.message
      end
      if Interventions.impact(interventions) == "high" && normalized["human_authorization_required"] != true
        raise Error, "proposals with high-impact interventions require human_authorization_required = true"
      end

      now = Time.current
      OrganizationChangeProposal.transaction do
        proposal = OrganizationChangeProposal.create!(
          enterprise:,
          company:,
          key: normalized["key"],
          version: normalized["version"],
          proposal_type: normalized["proposal_type"],
          state: normalized["state"],
          title: normalized["title"],
          capability_gap: normalized["capability_gap"],
          human_authorization_required: normalized["human_authorization_required"],
          payload: normalized,
          proposed_by: principal
        )

        approval_kind = proposal.proposal_type == "subsidiary_create" ? "human_subsidiary_authorization" : "organization_change_review"
        approval = Governance::ApprovalResolver.request!(
          enterprise:,
          subject: proposal,
          kind: approval_kind,
          actor:,
          company:,
          author_principal: principal,
          independent_review_required: true
        )
        proposal.update!(approval:)

        Governance::AuditEvent.record!(
          enterprise:,
          action: "organization.change_proposed",
          actor:,
          subject: proposal,
          subject_key: proposal.key,
          data: { proposal_type: proposal.proposal_type, human_authorization_required: proposal.human_authorization_required?, approval_id: approval.id },
          occurred_at: now
        )

        Governance::Events.publish!(
          event_type: "organization.change_proposed",
          enterprise:,
          subject: proposal,
          company_id: company&.id,
          actor:,
          occurred_at: now,
          data: {
            proposal_id: proposal.id,
            proposal_key: proposal.key,
            proposal_type: proposal.proposal_type,
            company_id: company&.id,
            capability_gap: proposal.capability_gap
          }
        )

        proposal
      end
    end

    def transition!(proposal:, to_state:, actor:, reviews: nil)
      target = to_state.to_s
      now = Time.current.utc.change(usec: 0)

      OrganizationChangeProposal.transaction do
        proposal.lock!
        from_state = proposal.state
        allowed = OrganizationChangeProposal::ALLOWED_TRANSITIONS.fetch(from_state, [])
        raise Error, "proposal transition '#{from_state}' -> '#{target}' is not permitted" unless allowed.include?(target)

        if %w[pilot active].include?(target)
          unless proposal.approval&.status_approved?
            raise Error, "proposal requires an approved Governance::Approval before transitioning to '#{target}'"
          end
          if proposal.proposal_type == "subsidiary_create" && !proposal.approval.resolved_by&.human?
            raise Error, "subsidiary_create proposals require explicit human authorization"
          end
        end

        updated_payload = proposal.payload.deep_dup
        updated_payload["state"] = target
        updated_payload["updated_at"] = now.iso8601
        if reviews.is_a?(Array) && reviews.any?
          updated_payload["reviews"] = updated_payload.fetch("reviews", []) + reviews.map(&:deep_stringify_keys)
        end
        validated_payload = Aeos::Contracts.validate!("organization/organization-change-proposal.v1.schema.json", updated_payload)

        proposal.update!(state: target, payload: validated_payload)

        if %w[pilot active merged retired].include?(target)
          Organizations::ChangeEvent.create!(
            enterprise: proposal.enterprise,
            change_type: "proposal_#{target}",
            subject_type: proposal.class.name,
            subject_id: proposal.id,
            subject_key: proposal.key,
            before: { "state" => from_state },
            after: { "state" => target },
            organization_change_proposal_id: proposal.id,
            correlation_id: Current.correlation_id,
            occurred_at: now
          )

          Governance::Events.publish!(
            event_type: "organization.change_applied",
            enterprise: proposal.enterprise,
            subject: proposal,
            company_id: proposal.company_id,
            actor:,
            occurred_at: now,
            data: {
              proposal_id: proposal.id,
              proposal_key: proposal.key,
              proposal_type: proposal.proposal_type,
              state: proposal.state,
              change_event_count: 1
            }
          )
        end

        Governance::AuditEvent.record!(
          enterprise: proposal.enterprise,
          action: "organization.change_transitioned",
          actor:,
          subject: proposal,
          subject_key: proposal.key,
          data: { from_state:, to_state: target },
          occurred_at: now
        )

        proposal
      end
    end
  end
end
