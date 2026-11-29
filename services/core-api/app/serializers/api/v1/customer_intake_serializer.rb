module Api
  module V1
    # JSON serializers for customer requests, plan versions, progress, blockers,
    # Work Order dependency edges and allocation suggestions (ADR-0025).
    module CustomerIntakeSerializer
      module_function

      def request_summary(req)
        current = req.plans.find(&:status_approved?)
        draft = req.plans.find(&:status_draft?)
        {
          id: req.id,
          key: req.key,
          title: req.title,
          company: OrganizationSerializer.company_ref(req.company),
          requesting_company: req.requesting_company && OrganizationSerializer.company_ref(req.requesting_company),
          requester_name: req.requester_name,
          requester_organization: req.requester_organization,
          priority: req.priority,
          state: req.state,
          submitted_by_principal_id: req.submitted_by_principal_id,
          parent_work_order_key: req.parent_work_order&.key,
          current_plan_version: current&.version,
          draft_plan_version: draft&.version,
          created_at: req.created_at.utc.iso8601,
          updated_at: req.updated_at.utc.iso8601
        }
      end

      def request_detail(req, progress:, events:, work_order_keys:)
        request_summary(req).merge(
          requester_contact: req.requester_contact,
          problem_statement: req.problem_statement,
          desired_outcome: req.desired_outcome,
          constraints: req.constraints,
          attachments: req.attachments,
          decline_reason: req.decline_reason,
          delivered_at: req.delivered_at&.utc&.iso8601,
          delivered_by_principal_id: req.delivered_by_principal_id,
          delivery_note: req.delivery_note,
          customer_acceptance: req.customer_acceptance,
          customer_acceptance_note: req.customer_acceptance_note,
          customer_acceptance_recorded_at: req.customer_acceptance_recorded_at&.utc&.iso8601,
          parent_work_order: req.parent_work_order && OperationsSerializer.work_order_summary(req.parent_work_order),
          plans: req.plans.sort_by(&:version).reverse.map { plan(_1, work_order_keys:) },
          work_items: progress.entries.map { work_item(_1, progress:) },
          rollup: progress.rollup,
          blockers: progress.blockers.map { blocker(_1) },
          thresholds: { stale_run_minutes: progress.stale_run_minutes, approval_pending_hours: progress.approval_pending_hours },
          events: events.map { event(_1) }
        )
      end

      def plan(plan, work_order_keys:)
        {
          id: plan.id,
          version: plan.version,
          status: plan.status,
          summary: plan.summary,
          items: plan.items_list,
          digest: plan.digest,
          revision_reason: plan.revision_reason,
          supersedes_version: plan.supersedes&.version,
          trigger_work_order_key: plan.trigger_work_order&.key,
          authored_by_principal_id: plan.authored_by_principal_id,
          author_display: plan.authored_by.display_name,
          author_kind: plan.author_kind,
          decided_by_principal_id: plan.decided_by_principal_id,
          decided_by_display: plan.decided_by&.display_name,
          decided_at: plan.decided_at&.utc&.iso8601,
          decision_note: plan.decision_note,
          work_order_keys: plan.work_order_map.transform_values { work_order_keys[_1] },
          created_at: plan.created_at.utc.iso8601
        }
      end

      # A Work Order in a company the reader cannot see keeps what the plan and the
      # roll-up need (key, title, state, company); its description and assignees
      # are withheld (ADR-0025 amendment 2026-11-29).
      def work_item(entry, progress:)
        visible = progress.visible?(entry.work_order)
        summary = OperationsSerializer.work_order_summary(entry.work_order)
        summary = summary.merge(description: nil, responsible_org_unit: nil, responsible_agent: nil) unless visible
        {
          ref: entry.ref,
          position: entry.position,
          level: entry.level,
          required: entry.item["required"],
          depends_on_refs: entry.item["depends_on"],
          work_order: summary,
          work_order_visible: visible,
          dependencies: progress.visible_dependencies(entry).map do |edge|
            { id: edge.id, kind: edge.kind, work_order_key: edge.depends_on.key, state: edge.depends_on.state,
              satisfied: CustomerIntake::Progress::SATISFIED_STATES.include?(edge.depends_on.state) }
          end
        }
      end

      def blocker(item)
        item.merge(since: item[:since]&.utc&.iso8601)
      end

      def event(event)
        {
          id: event.id,
          event: event.event,
          from_state: event.from_state,
          to_state: event.to_state,
          reason: event.reason,
          data: event.data,
          actor_principal_id: event.actor_principal_id,
          actor_display: event.actor_display,
          occurred_at: event.occurred_at.utc.iso8601
        }
      end

      def work_order_brief(wo)
        { key: wo.key, title: wo.title, state: wo.state, company_key: wo.company.key }
      end

      def dependency(edge)
        {
          id: edge.id,
          kind: edge.kind,
          origin: edge.origin,
          work_order: work_order_brief(edge.work_order),
          depends_on: work_order_brief(edge.depends_on),
          satisfied: CustomerIntake::Progress::SATISFIED_STATES.include?(edge.depends_on.state),
          created_by_display: edge.created_by_display,
          created_at: edge.created_at.utc.iso8601,
          retired_at: edge.retired_at&.utc&.iso8601,
          retired_by_display: edge.retired_by_display,
          retired_reason: edge.retired_reason
        }
      end
    end
  end
end
