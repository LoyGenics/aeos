require "test_helper"

module Api
  # ADR-0040: a Work Order's data classification is set at creation, changed only by
  # a person with manage rights before execution is approved, audited, and served.
  class WorkOrderDataClassificationApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "manager@example.test", grants: [ [ :company_manager, "software" ] ])
      @approver = create_human(@enterprise, email: "approver@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @media = create_human(@enterprise, email: "media@example.test", grants: [ [ :company_manager, "media" ] ])
      @worker = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "workflow-worker")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @worker, role: "company_manager", company: @software)
      agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @ai = Identity::Principal.create!(enterprise: @enterprise, kind: "ai", agent:, display_name: "BA agent")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @ai, role: "company_manager", company: @software)
      other = Organizations::Enterprise.create!(key: "other-ent", name: "Other Enterprise")
      @outsider = create_human(other, email: "outsider@example.test", grants: [ [ :enterprise_admin, nil ] ])

      @headers = %i[manager approver viewer media worker ai outsider].to_h do |name|
        [ name, bearer(Identity::ApiToken.issue!(principal: instance_variable_get("@#{name}"), name: name.to_s).last) ]
      end
    end

    def create_work_order(headers: @headers[:manager], **body)
      post "/api/v1/work_orders", params: { company_key: "software", title: "Classified work" }.merge(body), headers:, as: :json
    end

    def classify(key, value, headers: @headers[:manager], reason: "Customer invoices are confidential")
      post "/api/v1/work_orders/#{key}/data_classification", params: { data_classification: value, reason: }, headers:, as: :json
    end

    test "creation defaults to internal, accepts a classification, refuses unknown values and children below their parent" do
      create_work_order
      assert_response :created
      assert_equal "internal", json.dig("data", "data_classification")

      create_work_order(data_classification: "confidential")
      assert_response :created
      parent = json["data"]
      assert_equal "confidential", parent["data_classification"]
      assert_equal "confidential", Governance::AuditEvent.where(action: "work_order.created", subject_key: parent["key"]).sole.data["data_classification"]

      create_work_order(data_classification: "public")
      assert_response :unprocessable_content

      # A child inherits its parent's classification and is never classified below it.
      create_work_order(parent_work_order_id: parent["id"])
      assert_response :created
      assert_equal "confidential", json.dig("data", "data_classification")
      create_work_order(parent_work_order_id: parent["id"], data_classification: "internal")
      assert_response :unprocessable_content
      assert_match(/parent Work Order/, json["detail"])
      create_work_order(parent_work_order_id: parent["id"], data_classification: "restricted")
      assert_response :created
    end

    test "a person changes the classification before approval; afterwards it is locked" do
      create_work_order
      key = json.dig("data", "key")

      classify(key, "confidential", headers: { "X-CSRF-Token" => csrf_token })
      assert_response :unauthorized
      classify(key, "confidential", headers: @headers[:worker])
      assert_response :forbidden, "services never reclassify work"
      classify(key, "confidential", headers: @headers[:ai])
      assert_response :forbidden, "agents never reclassify work"
      classify(key, "confidential", headers: @headers[:viewer])
      assert_response :forbidden
      classify(key, "confidential", headers: @headers[:media])
      assert_response :not_found, "a Work Order the principal cannot see is not found"
      classify(key, "confidential", headers: @headers[:outsider])
      assert_response :not_found, "another enterprise's Work Order is not found"
      classify("WO-9999", "confidential")
      assert_response :not_found
      classify(key, "public")
      assert_response :unprocessable_content
      classify(key, "confidential", reason: "")
      assert_response :unprocessable_content

      classify(key, "confidential")
      assert_response :ok
      assert_equal "confidential", json.dig("data", "data_classification")
      audit = Governance::AuditEvent.where(action: "work_order.data_classification_changed", subject_key: key).sole
      assert_equal({ "from" => "internal", "to" => "confidential", "state" => "draft", "reason" => "Customer invoices are confidential" }, audit.data)
      assert_equal @manager.id, audit.actor_principal_id

      # Unchanged: no new audit event.
      classify(key, "confidential")
      assert_response :ok
      assert_equal 1, Governance::AuditEvent.where(action: "work_order.data_classification_changed", subject_key: key).count

      post "/api/v1/work_orders/#{key}/transitions", params: { event: "mark_ready" }, headers: @headers[:manager], as: :json
      assert_response :ok
      classify(key, "restricted")
      assert_response :ok, "still changeable while ready and the approval is pending"

      get "/api/v1/work_orders/#{key}", headers: @headers[:manager]
      assert_equal [ "restricted", false ], json["data"].values_at("data_classification", "data_classification_locked")
      approval = WorkManagement::WorkOrder.find_by!(enterprise: @enterprise, key:).approvals.sole
      post "/api/v1/approvals/#{approval.id}/resolve", params: { status: "approved" }, headers: @headers[:approver], as: :json
      assert_response :ok

      get "/api/v1/work_orders/#{key}", headers: @headers[:manager]
      assert_equal [ "approved", "restricted", true ], json["data"].values_at("state", "data_classification", "data_classification_locked")
      classify(key, "internal")
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:work-order-classification-locked", json["type"]

      # Blocked and unblocked back to ready keeps the granted approval: still locked.
      wo = WorkManagement::WorkOrder.find_by!(enterprise: @enterprise, key:)
      actor = Governance::Actor.for_principal(@manager)
      WorkManagement::Lifecycle.transition!(work_order: wo, event: "enqueue", actor:)
      WorkManagement::Lifecycle.transition!(work_order: wo, event: "block", actor:)
      WorkManagement::Lifecycle.transition!(work_order: wo, event: "unblock", to_state: "ready", actor:)
      assert_equal "ready", wo.reload.state
      classify(key, "internal")
      assert_response :unprocessable_content
      assert_equal "restricted", wo.reload.data_classification
    end

    test "a child cannot be reclassified below its parent" do
      create_work_order(data_classification: "confidential")
      parent = json["data"]
      create_work_order(parent_work_order_id: parent["id"])
      child_key = json.dig("data", "key")
      classify(child_key, "internal")
      assert_response :unprocessable_content
      classify(child_key, "restricted")
      assert_response :ok
    end

    test "the database refuses an unknown classification" do
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                              attributes: { title: "Constraint check" }, actor: Governance::Actor.for_principal(@manager))
      assert_raises(ActiveRecord::StatementInvalid) { wo.update_column(:data_classification, "public") }
    end
  end
end
