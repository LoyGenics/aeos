namespace :aeos do
  def aeos_actor(name) = Governance::Actor.system(name)

  def aeos_enterprise
    Organizations::Enterprise.find_by!(key: ENV.fetch("AEOS_ENTERPRISE", "aeos"))
  end

  namespace :blueprint do
    desc "Import an organization blueprint (default: organization/blueprints/aeos-org-blueprint.v0.3.0.yaml)"
    task :import, [ :path ] => :environment do |_, args|
      path = args[:path] || Rails.configuration.x.aeos.organization_path.join("blueprints/aeos-org-blueprint.v0.3.0.yaml")
      result = Organizations::BlueprintImporter.call(path:, actor: aeos_actor("blueprint-import"))
      puts "Blueprint #{result.blueprint_import.blueprint_key}@#{result.blueprint_import.version}: #{result.blueprint_import.outcome}"
      result.stats.each { |k, v| puts format("  %-32s %d", k, v) }
    end
  end

  namespace :standards do
    desc "Import the standards & skills registry snapshot (default: governance/registry.snapshot.json)"
    task :import, [ :path ] => :environment do |_, args|
      path = args[:path] || Rails.configuration.x.aeos.organization_path.parent.join("governance/registry.snapshot.json")
      result = Standards::RegistryImporter.call(path:, enterprise: aeos_enterprise, actor: aeos_actor("standards-import"))
      puts "Registry #{result.registry_import.registry_version} #{result.registry_import.digest}: #{result.registry_import.outcome}"
      result.stats.each { |k, v| puts format("  %-32s %d", k, v) }
    end
  end

  namespace :roles do
    desc "Apply the role catalog (default: organization/roles/role-catalog.v1.yaml)"
    task :import, [ :path ] => :environment do |_, args|
      path = args[:path] || Rails.configuration.x.aeos.organization_path.join("roles/role-catalog.v1.yaml")
      result = Workforce::RoleCatalogImporter.call(path:, enterprise: aeos_enterprise, actor: aeos_actor("role-catalog-import"))
      puts "Role catalog: #{result.to_h}"
    end
  end

  namespace :workforce do
    desc "Create and assign AI employee identities for vacant positions"
    task staff: :environment do
      result = Workforce::InitialStaffing.call(enterprise: aeos_enterprise, actor: aeos_actor("initial-staffing"))
      puts "Initial staffing: #{result.to_h}"
    end
  end

  namespace :principals do
    desc "Create a human enterprise admin: EMAIL=… NAME=… (password read from AEOS_ADMIN_PASSWORD or prompted)"
    task create_admin: :environment do
      email = ENV.fetch("EMAIL") { abort "EMAIL is required" }
      password = ENV["AEOS_ADMIN_PASSWORD"].presence || begin
        require "io/console"
        $stdout.print "Password (min 12 chars): "
        $stdin.noecho(&:gets).to_s.chomp.tap { puts }
      end
      principal = Identity::Bootstrap.create_admin!(enterprise: aeos_enterprise, email:, display_name: ENV.fetch("NAME", email), password:)
      puts "Created enterprise admin #{principal.email} (#{principal.id})"
    end
  end

  namespace :tokens do
    desc "Issue an API token for a principal: EMAIL=… or PRINCIPAL_ID=…, NAME=… (prints the token once)"
    task issue: :environment do
      principal = if ENV["PRINCIPAL_ID"]
        Identity::Principal.find(ENV["PRINCIPAL_ID"])
      else
        Identity::Principal.find_by!(email: ENV.fetch("EMAIL") { abort "EMAIL or PRINCIPAL_ID is required" }.downcase)
      end
      token, plaintext = Identity::ApiToken.issue!(principal:, name: ENV.fetch("NAME", "cli"))
      Governance::AuditEvent.record!(enterprise: principal.enterprise, action: "identity.api_token_issued",
                                     actor: aeos_actor("cli"), subject: token, subject_key: token.token_prefix,
                                     data: { principal_id: principal.id, name: token.name, expires_at: token.expires_at.iso8601 })
      puts "Token (shown once, store it securely): #{plaintext}"
    end
  end
end
