require_relative "boot"

require "rails"
# Pick the frameworks you want:
require "active_model/railtie"
require "active_job/railtie"
require "active_record/railtie"
# require "active_storage/engine"
require "action_controller/railtie"
# require "action_mailer/railtie"
# require "action_mailbox/engine"
# require "action_text/engine"
require "action_view/railtie"
# require "action_cable/engine"
require "rails/test_unit/railtie"

# Require the gems listed in Gemfile, including any gems
# you've limited to :test, :development, or :production.
Bundler.require(*Rails.groups)

module CoreApi
  class Application < Rails::Application
    # Initialize configuration defaults for originally generated Rails version.
    config.load_defaults 8.1

    # Please, add to the `ignore` list any other `lib` subdirectories that do
    # not contain `.rb` files, or that should not be reloaded or eager loaded.
    # Common ones are `templates`, `generators`, or `middleware`, for example.
    config.autoload_lib(ignore: %w[assets tasks])

    # Configuration for the application, engines, and railties goes here.
    #
    # These settings can be overridden in specific environments using the files
    # in config/environments, which are processed later.
    #
    # config.time_zone = "Central Time (US & Canada)"
    # config.eager_load_paths << Rails.root.join("extras")

    # Only loads a smaller set of middleware suitable for API only apps.
    # Middleware like session, flash, cookies can be added back manually.
    # Skip views, helpers and assets when generating a new resource.
    config.api_only = true

    # --- AEOS configuration -------------------------------------------------
    config.time_zone = "UTC"
    config.active_record.default_timezone = :utc
    # Parallel v5.1 workstreams were assigned disjoint migration timestamp ranges,
    # some later than "now + 1 day"; Rails 8.1 would refuse to load the schema
    # until then. Ordering and uniqueness still come from the timestamps.
    config.active_record.validate_migration_timestamps = false

    # UUID primary keys (uuidv7() requires PostgreSQL 18+, see ADR-0003).
    config.generators do |g|
      g.orm :active_record, primary_key_type: :uuid
      g.test_framework :test_unit, fixture: false
    end

    # Browser clients use an encrypted, HttpOnly cookie session (CSRF-protected);
    # API-only mode strips these middlewares, so add them back explicitly.
    config.session_store :cookie_store,
      key: "_aeos_session",
      httponly: true,
      same_site: :lax,
      secure: Rails.env.production?,
      expire_after: 12.hours
    config.middleware.use ActionDispatch::Cookies
    config.middleware.use config.session_store, config.session_options

    # Reject cross-origin state-changing requests even when a token is present.
    config.action_controller.forgery_protection_origin_check = true

    # Location of the language-neutral contracts (JSON Schemas, OpenAPI) and the
    # organization blueprints. Overridable for container builds.
    config.x.aeos.contracts_path = Pathname(ENV.fetch("AEOS_CONTRACTS_PATH", Rails.root.join("../../packages/contracts").to_s)).expand_path
    config.x.aeos.organization_path = Pathname(ENV.fetch("AEOS_ORGANIZATION_PATH", Rails.root.join("../../organization").to_s)).expand_path
  end
end
