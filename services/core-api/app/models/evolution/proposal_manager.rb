module Evolution
  # Manages creation and lifecycle transitions of OrganizationChangeProposals,
  # creating linked Governance::Approvals, enforcing explicit human
  # authorization for subsidiary creation, recording immutable
  # Organizations::ChangeEvent rows, and publishing integration events.
  module ProposalManager
    class Error < StandardError; end

    SCHEMA = "organization/organization-change-proposal.v1.schema.json".freeze
    REVIEWABLE_STATES = %w[review pilot active reassessment].freeze
    REVIEWED_ACTION = "organization.change_reviewed".freeze
    REVIEW_FIELDS = %w[reviewer_function verdict evidence_refs uncertainty rationale].freeze

    module_function

    # Records `principal`'s own independent review (ADR-0024 amendment 2026-11-29).
    # A review is always written by the reviewing principal themself: reviewer_id
    # is the authenticated principal and recorded_at the server time; naming
    # anyone else is refused. Only reviews recorded this way (an
    # `organization.change_reviewed` audit event by the reviewer) count towards
    # the review gate in Evolution::Interventions.
    def record_review!(proposal:, principal:, review:, actor:)
      review = review.is_a?(Hash) ? review.deep_stringify_keys : {}
      if review["reviewer_id"].present? && review["reviewer_id"] != principal.id
        raise Error, "a review is recorded by the reviewer themself; reviewer_id must be your own principal id"
      end
      raise Error, "the proposer cannot review their own proposal" if proposal.proposed_by_principal_id == principal.id

      now = Time.current.utc.change(usec: 0)
      OrganizationChangeProposal.transaction do
        proposal.lock!
        unless REVIEWABLE_STATES.include?(proposal.state)
          raise Error, "reviews are recorded while the proposal is #{REVIEWABLE_STATES.join(', ')}; it is #{proposal.state}"
        end

        entry = review.slice(*REVIEW_FIELDS).compact.merge("reviewer_id" => principal.id, "recorded_at" => now.iso8601)
        payload = proposal.payload.deep_dup
        payload["reviews"] = payload.fetch("reviews", []) + [ entry ]
        payload["updated_at"] = now.iso8601
        proposal.update!(payload: Aeos::Contracts.validate!(SCHEMA, payload))
        record_review_event!(proposal, entry, actor:, now:)
        proposal
      end
    end

    # Reviews recorded by the reviewers themselves, oldest first: the review
    # document of each `organization.change_reviewed` audit event whose actor is
    # the named reviewer.
    def recorded_reviews(proposal)
      Governance::AuditEvent.where(enterprise_id: proposal.enterprise_id, action: REVIEWED_ACTION,
                                   subject_type: proposal.class.name, subject_id: proposal.id)
                            .where.not(actor_principal_id: nil).order(:occurred_at, :id)
                            .filter_map do |event|
        review = event.data["review"]
        review.merge("audit_event_id" => event.id) if review.is_a?(Hash) && review["reviewer_id"] == event.actor_principal_id
      end
    end

    def record_review_event!(proposal, review, actor:, now:)
      raise Error, "a review needs an authenticated reviewer" unless actor.principal_id.present? && actor.principal_id == review["reviewer_id"]

      Governance::AuditEvent.record!(enterprise: proposal.enterprise, action: REVIEWED_ACTION, actor:, subject: proposal,
                                     subject_key: proposal.key, data: { review: }, occurred_at: now)
    end
    private_class_method :record_review_event!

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
        own_reviews = []
        if reviews.is_a?(Array) && reviews.any?
          # Entries naming the acting principal (other than the proposer) are their
          # own reviews and are recorded as such; entries naming anyone else stay in
          # the document as submitted claims and never count towards the review gate.
          entries = reviews.map { _1.is_a?(Hash) ? _1.deep_stringify_keys : _1 }
          reviewer_id = actor.principal_id.presence
          reviewer_id = nil if reviewer_id == proposal.proposed_by_principal_id
          own, claims = entries.partition { _1.is_a?(Hash) && reviewer_id && _1["reviewer_id"] == reviewer_id }
          own_reviews = own.map { _1.merge("recorded_at" => now.iso8601) }
          updated_payload["reviews"] = updated_payload.fetch("reviews", []) + claims + own_reviews
        end
        validated_payload = Aeos::Contracts.validate!(SCHEMA, updated_payload)

        proposal.update!(state: target, payload: validated_payload)
        own_reviews.each { record_review_event!(proposal, _1, actor:, now:) }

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
