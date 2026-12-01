Rails.application.routes.draw do
  # Liveness probe: 200 if the app boots, 500 otherwise.
  get "up" => "rails/health#show", as: :rails_health_check

  # Contract: packages/contracts/openapi/core-api.v1.yaml
  namespace :api, defaults: { format: :json } do
    namespace :v1 do
      get "csrf", to: "csrf#show"
      resource :session, only: %i[show create destroy]
      resource :enterprise, only: :show
      resources :companies, only: %i[index show], param: :key
      resources :org_units, only: :show, param: :key, format: false, constraints: { key: %r{[^/]+} }
      resources :agents, only: %i[index show], param: :handle, format: false, constraints: { handle: %r{[^/]+} } do
        get :performance, on: :member
        # Agent Inspector: the latest recorded run in a visible company (ADR-0014 §3)
        get :latest_run, on: :member
        # Evidence-backed agent capability profiles and skills (ADR-0029)
        get :capability_profile, on: :member, to: "agent_skills#profile"
        resources :skills, only: %i[index show create], controller: "agent_skills", format: false, constraints: { agent_handle: %r{[^/]+} } do
          member do
            post :assessments
            post :evidence
            post :transitions
          end
        end
      end
      resources :capability_packages, only: %i[show create] do
        collection do
          post :import
          # Dry run of an import: compatibility per recipient, nothing written (ADR-0034)
          post :compatibility
        end
      end
      resources :capability_transfers, only: :show do
        member do
          post :quarantine
          post :rollback
        end
      end
      resources :roles, only: :index
      resources :capabilities, only: :index do
        collection { get :match }
      end
      get "search", to: "search#index"
      resources :blueprint_imports, only: :index
      resources :audit_events, only: :index

      # Standards & Skills registry (Milestone 2)
      get "registry", to: "registry#show"
      get "registry/standards", to: "registry#standards"
      get "registry/skills", to: "registry#skills"
      get "registry/golden_paths", to: "registry#golden_paths"

      # Work Management & Governance Approvals (Milestone 3)
      resources :work_orders, only: %i[index show create], param: :key, format: false, constraints: { key: %r{[^/]+} } do
        post :transitions, on: :member
        post :data_classification, on: :member
        resources :execution_requests, only: :create
        resources :dependencies, only: %i[index create], controller: "work_order_dependencies"
        # Business Analyst questions and the requester's answers (ADR-0032)
        resources :clarifications, only: %i[index create], controller: "work_order_clarifications" do
          post :answer, on: :member
        end
        resource :assignment, only: :create, controller: "work_order_assignments"
      end
      resources :execution_requests, only: :index do
        member do
          post :claim
          post :start
          post :reject
        end
      end
      resources :approvals, only: :index do
        post :resolve, on: :member
      end
      resources :standing_approval_policies, only: %i[index create] do
        post :revoke, on: :member
      end
      # Pending human actions for the signed-in principal (read-only aggregation)
      resources :action_items, only: :index

      # Enterprise operations lifecycle: customer requests, plans, delivery (ADR-0025)
      resources :customer_requests, only: %i[index show create], param: :key, format: false, constraints: { key: %r{[^/]+} } do
        member do
          post :transitions
          post :delivery
          post :customer_acceptance
        end
        resources :plans, only: :create, controller: "customer_request_plans", param: :version do
          post :decision, on: :member
        end
      end
      get "allocation/suggestions", to: "allocation_suggestions#index"

      # Execution Backends & Agent Runs (Milestones 3–4)
      resources :execution_backends, only: %i[index create]
      # AI connections (ADR-0022): references to credentials, never secrets; retired, never deleted.
      resources :ai_connections, only: %i[index show create], param: :key, format: false, constraints: { key: %r{[^/]+} } do
        member do
          patch "", action: :update
          post :health
          post :retire
        end
      end
      resources :agent_runs, only: %i[index show create] do
        member do
          post :impact_predictions
          post :complete
          post :cancel
          post :heartbeat
          post :interactions
        end
      end

      # Scheduled operations and Technology Radar (ADR-0023)
      resources :schedules, only: %i[index show create] do
        member do
          post :pause
          post :resume
          post :cancel
          post :run_now
          get :occurrences
        end
      end
      resources :schedule_occurrences, only: [] do
        post :claim, on: :collection
        member do
          post :work_order
          post :operation, action: :run_operation
          post :fail, action: :report_failure
        end
      end
      namespace :technology_radar do
        resources :sources, only: %i[index create] do
          post :retire, on: :member
        end
        resources :entries, only: :index
        resources :scans, only: %i[index show create]
        resources :advisories, only: :index
      end

      # AI Academy (ADR-0028)
      namespace :academy do
        resources :briefs, only: %i[index show] do
          post :build, on: :collection
          resources :practice_assignments, only: %i[index create]
        end
        resources :study_queues, only: :index
      end

      # FinOps (Milestone 6)
      get "finops/summary", to: "finops#summary"
      # Company monthly budgets and budget alerts (ADR-0037)
      get "finops/company_budgets", to: "finops#company_budgets"
      get "finops/company_budgets/:company_key", to: "finops#company_budget", format: false, constraints: { company_key: %r{[^/]+} }
      post "finops/company_budgets/:company_key", to: "finops#set_company_budget", format: false, constraints: { company_key: %r{[^/]+} }
      get "finops/budget_alerts", to: "finops#budget_alerts"

      # Experience & Continuous Improvement (Milestone 7)
      namespace :experience do
        resources :episodes, only: %i[index create] do
          post :reuse_consent, on: :member
        end
        resources :lessons, only: %i[index show create] do
          member do
            post :transition
            post :revise
            post :rollback
            post :outcomes, action: :record_outcome
            post "contradictions/:contradiction_id/resolve", action: :resolve_contradiction, as: :resolve_contradiction
          end
        end
      end

      # Organizational Evolution (Milestone 8)
      namespace :evolution do
        resources :proposals, only: %i[index create] do
          member do
            post :transition
            post :reviews
            post :apply
            post :revert
          end
        end
        get "capability_gaps", to: "capability_gaps#index"
        get "sprawl_report", to: "sprawl_reports#show"
        get "performance", to: "performance#index"
      end

      # Research Platform (Milestone 9)
      namespace :research do
        resources :experiments, only: %i[index create] do
          post :results, on: :member, action: :record_results
        end
      end

      # Living World Visual Control Plane (Milestone 10–11, ADR-0014)
      get "world/scene", to: "world#scene"
      get "world/projection", to: "world#projection"
      get "world/stream", to: "world_streams#show"

      # Operations Network graphs, traces, investigations and history (ADR-0026)
      get "operations/work_graph", to: "operations_network#work_graph"
      get "operations/interaction_graph", to: "operations_network#interaction_graph"
      get "operations/experience_graph", to: "operations_network#experience_graph"
      get "operations/organization_changes", to: "operations_network#organization_changes"
      get "operations/work_orders/:key/trace", to: "operations_network#trace", format: false, constraints: { key: %r{[^/]+} }
      get "operations/work_orders/:key/investigation", to: "operations_network#investigation", format: false, constraints: { key: %r{[^/]+} }
    end
  end
end
