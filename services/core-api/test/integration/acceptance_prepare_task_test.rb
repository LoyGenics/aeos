require "test_helper"
require "rake"

# aeos:acceptance:prepare creates the owner-acceptance Work Orders as drafts and
# never moves them further (docs/acceptance/OWNER_ACCEPTANCE.md).
class AcceptancePrepareTaskTest < ActiveSupport::TestCase
  SPEC = Rails.root.join("../../docs/acceptance/learning-loop-work-orders.json")

  setup do
    Rails.application.load_tasks if Rake::Task.tasks.none? { _1.name == "aeos:acceptance:prepare" }
    @enterprise = build_small_enterprise
    @manager = create_human(@enterprise, email: "manager@example.test", grants: [ [ :company_manager, "software" ] ])
    create_human(@enterprise, email: "media@example.test", grants: [ [ :company_manager, "media" ] ])
  end

  test "creates every listed Work Order once, as a draft requested by the named person" do
    out = run_task("AS" => "manager@example.test")
    keys = JSON.parse(File.read(SPEC))["work_orders"].map { _1["idempotency_key"] }
    orders = WorkManagement::WorkOrder.where(enterprise: @enterprise, idempotency_key: keys).to_a

    assert_equal keys.size, orders.size
    assert orders.all? { _1.state == "draft" && _1.requester_principal_id == @manager.id }
    assert orders.all? { _1.approval_policy["independent_review_required"] == true }
    assert_equal 0, Governance::Approval.where(enterprise: @enterprise, work_order_id: orders.map(&:id)).count
    assert_match "Created", out

    again = run_task("AS" => "manager@example.test")
    assert_equal keys.size, WorkManagement::WorkOrder.where(enterprise: @enterprise, idempotency_key: keys).count
    assert_match "Exists", again
  end

  test "refuses a person who may not request Work Orders in the company" do
    error = assert_raises(SystemExit) { run_task("AS" => "media@example.test") }
    assert_equal 1, error.status
    assert_equal 0, WorkManagement::WorkOrder.where(enterprise: @enterprise).count
  end

  test "refuses an unknown or non-human requester" do
    assert_raises(SystemExit) { run_task("AS" => "nobody@example.test") }
    assert_equal 0, WorkManagement::WorkOrder.where(enterprise: @enterprise).count
  end

  private

  def run_task(env)
    env = { "AEOS_ENTERPRISE" => @enterprise.key, "FILE" => SPEC.to_s }.merge(env)
    previous = env.keys.index_with { ENV[_1] }
    env.each { |key, value| ENV[key] = value }
    task = Rake::Task["aeos:acceptance:prepare"]
    task.reenable
    out, err = capture_io { task.invoke }
    out + err
  ensure
    previous&.each { |key, value| ENV[key] = value }
  end
end
