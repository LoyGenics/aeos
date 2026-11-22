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
      resources :agents, only: %i[index show], param: :handle, format: false, constraints: { handle: %r{[^/]+} }
      resources :roles, only: :index
      resources :capabilities, only: :index
      get "search", to: "search#index"
      resources :blueprint_imports, only: :index
      resources :audit_events, only: :index

      # Standards & Skills registry (Milestone 2)
      get "registry", to: "registry#show"
      get "registry/standards", to: "registry#standards"
      get "registry/skills", to: "registry#skills"
      get "registry/golden_paths", to: "registry#golden_paths"
    end
  end
end
