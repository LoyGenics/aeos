module Api
  module V1
    # JSON serializers for Work Orders, Approvals, Execution Backends, Agent
    # Runs, and sealed Impact Predictions.
    module OperationsSerializer
      module_function

      def work_order_summary(wo)
        {
          id: wo.id,
          key: wo.key,
          title: wo.title,
          description: wo.description,
          state: wo.state,
          parent_work_order_id: wo.parent_work_order_id,
          company: OrganizationSerializer.company_ref(wo.company),
          requesting_company: wo.requesting_company && OrganizationSerializer.company_ref(wo.requesting_company),
          requester_principal_id: wo.requester_principal_id,
          responsible_org_unit: wo.responsible_org_unit && OrganizationSerializer.org_unit_ref(wo.responsible_org_unit),
          responsible_agent: wo.responsible_agent && OrganizationSerializer.agent_ref(wo.responsible_agent),
          required_capabilities: wo.required_capabilities,
          risk_classification: wo.risk_classification,
          data_classification: wo.data_classification,
          retries_used: wo.retries_used,
          rework_cycles_used: wo.rework_cycles_used,
          delegation_depth: wo.delegation_depth,
          deadline_at: wo.deadline_at&.utc&.iso8601,
          deadline_overdue: wo.deadline_overdue?,
          created_at: wo.created_at.utc.iso8601,
          updated_at: wo.updated_at.utc.iso8601
        }
      end

      def work_order_detail(wo, transitions:, approvals:, agent_runs:)
        detail = work_order_summary(wo).merge(
          requirements: wo.requirements,
          acceptance_criteria: wo.acceptance_criteria,
          deliverables: wo.deliverables,
          dependencies: wo.dependencies,
          budget: wo.budget,
          risk: wo.risk,
          approval_policy: wo.approval_policy,
          blocked_reason_code: blocked_reason_code(wo, transitions),
          data_classification_locked: wo.data_classification_locked?,
          transitions: transitions.map { work_order_transition(_1) },
          approvals: approvals.map { approval(_1) },
          agent_runs: agent_runs.map { agent_run_summary(_1) }
        )
        if (practice = ::Academy::PracticeAssignment.for_work_order(wo))
          detail[:academy_practice] = {
            assignment_id: practice.id,
            learner: OrganizationSerializer.agent_ref(practice.learner),
            learner_eligible: practice.learner_eligible?
          }
        end
        detail
      end

      # Reason code of the current block (ADR-0032), from the preloaded transition ledger.
      def blocked_reason_code(wo, transitions)
        return nil unless wo.state == "blocked"

        transitions.select { _1.to_state == "blocked" }.max_by { [ _1.occurred_at, _1.id ] }&.reason_code
      end

      def work_order_transition(t)
        {
          id: t.id,
          from_state: t.from_state,
          to_state: t.to_state,
          event: t.event,
          reason: t.reason,
          reason_code: t.reason_code,
          actor_principal_id: t.actor_principal_id,
          actor_display: t.actor_display,
          correlation_id: t.correlation_id,
          occurred_at: t.occurred_at.utc.iso8601
        }
      end

      def approval(a)
        {
          id: a.id,
          company_id: a.company_id,
          work_order_id: a.work_order_id,
          work_order_key: a.work_order&.key,
          subject_type: a.subject_type,
          subject_id: a.subject_id,
          kind: a.kind,
          status: a.status,
          independent_review_required: a.independent_review_required,
          requested_by_principal_id: a.requested_by_principal_id,
          author_principal_id: a.author_principal_id,
          resolved_by_principal_id: a.resolved_by_principal_id,
          resolved_by_policy_id: a.resolved_by_policy_id,
          resolution_note: a.resolution_note,
          requested_at: a.requested_at.utc.iso8601,
          resolved_at: a.resolved_at&.utc&.iso8601
        }
      end

      def execution_backend(backend)
        {
          id: backend.id,
          key: backend.key,
          contract: backend.contract,
          provider: backend.provider,
          integration: backend.integration,
          availability_status: backend.availability_status,
          unattended_use: backend.unattended_use,
          credential_boundary: backend.credential_boundary,
          descriptor: backend.descriptor,
          created_at: backend.created_at.utc.iso8601,
          updated_at: backend.updated_at.utc.iso8601
        }
      end

      def standing_approval_policy(policy)
        {
          id: policy.id,
          company: OrganizationSerializer.company_ref(policy.company),
          approval_kind: policy.approval_kind,
          max_risk: policy.max_risk,
          note: policy.note,
          created_by_principal_id: policy.created_by_principal_id,
          created_by_display: policy.created_by.display_name,
          expires_at: policy.expires_at.utc.iso8601,
          revoked_at: policy.revoked_at&.utc&.iso8601,
          revoked_by_principal_id: policy.revoked_by_principal_id,
          active: policy.active?,
          created_at: policy.created_at.utc.iso8601
        }
      end

      def execution_request(req)
        {
          id: req.id,
          company: OrganizationSerializer.company_ref(req.company),
          work_order_id: req.work_order_id,
          work_order_key: req.work_order.key,
          status: req.status,
          repository_key: req.repository_key,
          agents: req.agents.slice(*Execution::ExecutionRequest::AGENT_ROLES),
          model: req.model,
          skip_experience: req.skip_experience,
          requested_by_principal_id: req.requested_by_principal_id,
          claimed_by_principal_id: req.claimed_by_principal_id,
          claimed_at: req.claimed_at&.utc&.iso8601,
          workflow_id: req.workflow_id,
          started_at: req.started_at&.utc&.iso8601,
          status_reason: req.status_reason,
          created_at: req.created_at.utc.iso8601
        }
      end

      def agent_interaction(interaction)
        {
          id: interaction.id,
          kind: interaction.kind,
          work_order_id: interaction.work_order_id,
          source_agent_id: interaction.source_agent_id,
          target_agent_id: interaction.target_agent_id,
          source_agent_run_id: interaction.source_agent_run_id,
          target_agent_run_id: interaction.target_agent_run_id,
          artifact_digests: interaction.artifact_digests,
          started_event_id: interaction.started_event_id,
          started_at: interaction.started_at.utc.iso8601,
          ended_at: interaction.ended_at&.utc&.iso8601
        }
      end

      def agent_run_summary(run)
        {
          id: run.id,
          work_order_id: run.work_order_id,
          work_order_key: run.work_order.key,
          company: OrganizationSerializer.company_ref(run.company),
          agent: OrganizationSerializer.agent_ref(run.agent),
          backend_key: run.execution_backend.key,
          status: run.status,
          governing_risk: run.governing_risk,
          standards_lock_digest: run.standards_lock_digest,
          context_packet_digest: run.context_packet_digest,
          execution_metadata_digest: run.execution_metadata_digest,
          first_mutation_at: run.first_mutation_at&.utc&.iso8601,
          started_at: run.started_at&.utc&.iso8601,
          ended_at: run.ended_at&.utc&.iso8601,
          heartbeat_at: run.heartbeat_at&.utc&.iso8601,
          last_evidence_event_id: run.last_evidence_event_id,
          created_at: run.created_at.utc.iso8601
        }
      end

      def agent_run_detail(run, predictions:)
        agent_run_summary(run).merge(
          context_packet: run.context_packet,
          request_payload: run.request_payload,
          result_payload: run.result_payload,
          execution_metadata: run.execution_metadata,
          impact_predictions: predictions.map { impact_prediction(_1) }
        )
      end

      # Agent Inspector view of one run. Fields the run did not record are null
      # (never a fake zero): a run still in progress has no execution metadata yet.
      def agent_latest_run(agent, run, usage:, visible_lessons:)
        base = { agent: OrganizationSerializer.agent_ref(agent) }
        return base.merge(activity_state: "no_activity_recorded", run: nil) unless run

        metadata = run.execution_metadata.is_a?(Hash) ? run.execution_metadata : {}
        recorded = metadata.present?
        model = metadata["model"]
        harness = metadata["harness"] || {}
        backend = run.execution_backend
        base.merge(
          activity_state: "recorded",
          run: {
            id: run.id, status: run.status, work_order_key: run.work_order.key, company: OrganizationSerializer.company_ref(run.company),
            created_at: run.created_at.utc.iso8601, started_at: run.started_at&.utc&.iso8601, ended_at: run.ended_at&.utc&.iso8601,
            metadata_recorded: recorded,
            backend: { key: backend.key, contract: backend.contract, provider: backend.provider,
                       client_version: metadata.dig("backend", "client_version") },
            model: model.is_a?(Hash) ? model.slice("provider", "requested", "resolved", "pinned") : nil,
            tools: recorded ? Array(harness["tools"]) : nil,
            memory_mode: harness["memory_mode"],
            skip_experience: harness.key?("skip_experience") ? harness["skip_experience"] : nil,
            data_origin: metadata.dig("research", "data_origin"),
            usage: usage_totals(usage),
            served_lessons: served_lesson_refs(run).map { served_lesson(_1, visible_lessons[_1["id"]]) }
          }
        )
      end

      def served_lesson_refs(run)
        refs = run.execution_metadata.is_a?(Hash) ? Array(run.execution_metadata.dig("harness", "experience_refs")) : []
        refs.select { _1.is_a?(Hash) && _1["kind"] == "lesson" }
      end

      # A lesson in a company the caller cannot see is listed by its pinned digest only.
      def served_lesson(ref, lesson)
        { id: ref["id"], version: ref["version"], digest: ref["digest"], disclosure_level: ref["disclosure_level"], visible: lesson.present?,
          key: lesson&.key, title: lesson&.title, status: lesson&.status }
      end

      # Recorded usage by kind, unit and measurement class; the amount is null when
      # the measurement is unknown (ADR-0013: never a fake zero).
      def usage_totals(events)
        events.group_by { [ _1.kind, _1.unit, _1.measurement ] }.map do |(kind, unit, measurement), rows|
          amounts = rows.map(&:amount)
          total = measurement == "unknown" || amounts.any?(&:nil?) ? nil : amounts.sum(BigDecimal("0"))
          { kind:, unit:, measurement:, amount: total && decimal_string(total), entries: rows.size }
        end
      end

      def decimal_string(value)
        value.to_s("F").sub(/\.0+\z/, "")
      end

      def impact_prediction(pred)
        {
          id: pred.id,
          prediction_id: pred.prediction_id,
          agent_run_id: pred.agent_run_id,
          work_order_id: pred.work_order_id,
          risk_level: pred.risk_level,
          depth: pred.depth,
          digest: pred.digest,
          supersedes_prediction_id: pred.supersedes_prediction_id,
          recorded_at: pred.recorded_at.utc.iso8601,
          received_at: pred.received_at.utc.iso8601,
          payload: pred.payload
        }
      end
    end
  end
end
