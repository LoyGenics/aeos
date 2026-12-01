require "test_helper"

module Finance
  # ADR-0037: two execution requests that each fit the company budget alone,
  # but not together, must not both be accepted. Runs on real connections with
  # committed data (no wrapping test transaction), one thread per request.
  class CompanyBudgetConcurrencyTest < ActiveSupport::TestCase
    self.use_transactional_tests = false

    teardown do
      ActiveRecord::Base.connection_pool.with_connection do |connection|
        connection.truncate_tables(*(connection.tables - %w[schema_migrations ar_internal_metadata]))
      end
    end

    def approved_work_order(enterprise, company, manager, admin, title)
      actor = Governance::Actor.for_principal(manager)
      wo, = WorkManagement::Lifecycle.create!(enterprise:, company:, requester_principal: manager,
                                              attributes: { title:, risk: { classification: "low" }, budget: { limit: "60" } }, actor:)
      wo, = WorkManagement::Lifecycle.transition!(work_order: wo, event: "mark_ready", actor:)
      Governance::ApprovalResolver.resolve!(approval: wo.approvals.find_by!(kind: "before_execution", status: "pending"), status: "approved", principal: admin)
      WorkManagement::Lifecycle.transition!(work_order: wo.reload, event: "approve", actor: Governance::Actor.for_principal(admin)).first
    end

    test "concurrent acceptances serialize on the company row; the second sees the first and is refused" do
      enterprise = build_small_enterprise
      software = Organizations::Company.find_by!(enterprise:, key: "software")
      admin = create_human(enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      manager = create_human(enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      handles = Workforce::Agent.joins(assignments: { position: :org_unit })
                                .where(enterprise:, org_units: { company_id: software.id }).distinct.limit(4).pluck(:handle)
      agents = %w[business_analyst architect engineer qa].zip(handles).to_h
      CompanyBudgets.set!(company: software, monthly_limit_usd: "100", reason: "Concurrency test", principal: admin,
                          actor: Governance::Actor.for_principal(admin))
      first_order = approved_work_order(enterprise, software, manager, admin, "First of two")
      second_order = approved_work_order(enterprise, software, manager, admin, "Second of two")
      actor = Governance::Actor.for_principal(manager)
      request = ->(work_order) do
        Execution::ExecutionRequests.request!(work_order:, principal: manager, repository_key: "invoice-utils", agents:, model: nil, actor:)
      end
      [ Execution::ExecutionRequests, CompanyBudgets::Exceeded, Execution::ExecutionRequest ].each(&:name) # load before threading

      inserted = Queue.new
      release = Queue.new
      first = Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do
          ActiveRecord::Base.transaction do
            request.call(first_order)
            inserted << :inserted
            release.pop # keep the company lock and the uncommitted request
          end
        end
      end
      assert_equal :inserted, inserted.pop

      # Without the lock, a reader cannot see the first request yet: both checks would pass.
      unlocked = ActiveRecord::Base.connection_pool.with_connection { CompanyBudgets.status(software) }
      assert_equal [ BigDecimal("0"), 0 ], [ unlocked.committed_usd, unlocked.open_request_count ]

      outcome = Queue.new
      second = Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do
          outcome << begin
            request.call(second_order)
          rescue CompanyBudgets::Exceeded => error
            error
          end
        end
      end
      assert_nil second.join(0.5), "the second acceptance waits for the company row lock"

      release << :commit
      first.join(10)
      assert second.join(10), "the second acceptance finishes once the first commits"
      result = outcome.pop
      assert_kind_of CompanyBudgets::Exceeded, result
      assert_match(/60.00 USD committed to 1 execution\(s\) in flight \+ 60.00 USD/, result.message)
      assert_equal [ first_order.id ], Execution::ExecutionRequest.where(company: software).pluck(:work_order_id)
    ensure
      release&.<<(:commit)
      [ first, second ].compact.each { _1.join(10) }
    end
  end
end
