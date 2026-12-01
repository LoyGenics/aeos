# Owner acceptance preparation (docs/acceptance/OWNER_ACCEPTANCE.md).
#
# Creates the Work Orders listed in an acceptance file as drafts requested by a
# named person. It never marks them ready, approves, runs or verifies anything:
# those stay human steps under the Work Order's approval policy.
namespace :aeos do
  namespace :acceptance do
    desc "Create the acceptance Work Orders of FILE as drafts requested by AS=email (idempotent) [FILE=docs/acceptance/learning-loop-work-orders.json] [AEOS_ENTERPRISE=…]"
    task prepare: :environment do
      enterprise = aeos_enterprise
      email = ENV.fetch("AS") { abort "AS=<email of the person requesting the Work Orders> is required" }
      principal = Identity::Principal.find_by(enterprise:, email: email.strip.downcase)
      abort "#{email} is not an active person of #{enterprise.key}" unless principal&.human? && principal.status_active?

      path = ENV.fetch("FILE") { Rails.root.join("../../docs/acceptance/learning-loop-work-orders.json").to_s }
      spec = JSON.parse(File.read(path))
      abort "#{path} is not an aeos.acceptance-work-orders/v1 file" unless spec["schema"] == "aeos.acceptance-work-orders/v1"

      company = Organizations::Company.find_by(enterprise:, key: spec.fetch("company_key"))
      abort "Unknown company_key #{spec['company_key']}" unless company
      probe = WorkManagement::WorkOrder.new(enterprise:, company:)
      abort "#{principal.email} may not request Work Orders in #{company.key}" unless WorkManagement::WorkOrderPolicy.new(principal, probe).create?

      defaults = spec.fetch("defaults", {})
      actor = Governance::Actor.for_principal(principal)
      spec.fetch("work_orders").each do |entry|
        attributes = defaults.slice("budget", "risk", "approval_policy")
                             .merge(entry.slice("title", "description", "requirements", "acceptance_criteria", "idempotency_key"))
        work_order, created = WorkManagement::Lifecycle.create!(enterprise:, company:, requester_principal: principal, attributes:, actor:)
        puts "#{created ? 'Created' : 'Exists '} #{work_order.key} (#{work_order.state}) #{entry['role_in_acceptance']}: #{work_order.title}"
      end
    rescue WorkManagement::Lifecycle::IdempotencyConflict, ActiveRecord::RecordInvalid => e
      abort "Preparation refused: #{e.message}"
    end
  end
end
