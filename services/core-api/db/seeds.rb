# Idempotent seed: organization blueprint, role catalog, initial staffing and
# (development only) a local enterprise admin.
#
# The dev admin password is never hardcoded. It is taken from
# AEOS_DEV_ADMIN_PASSWORD or generated once and written to
# tmp/dev-admin-credentials.txt (git-ignored, mode 0600).

organization = Rails.configuration.x.aeos.organization_path
actor = ->(name) { Governance::Actor.system(name) }

result = Organizations::BlueprintImporter.call(
  path: organization.join("blueprints/aeos-org-blueprint.v0.3.0.yaml"), actor: actor.("seed")
)
puts "Blueprint #{result.blueprint_import.blueprint_key}@#{result.blueprint_import.version}: #{result.blueprint_import.outcome}"
enterprise = result.blueprint_import.enterprise

roles = Workforce::RoleCatalogImporter.call(path: organization.join("roles/role-catalog.v1.yaml"), enterprise:, actor: actor.("seed"))
puts "Role catalog: #{roles.to_h}"

staffing = Workforce::InitialStaffing.call(enterprise:, actor: actor.("seed"))
puts "Initial staffing: #{staffing.to_h}"

registry = Standards::RegistryImporter.call(
  path: organization.parent.join("governance/registry.snapshot.json"), enterprise:, actor: actor.("seed")
)
puts "Standards registry #{registry.registry_import.registry_version}: #{registry.registry_import.outcome}"

if Rails.env.development?
  email = ENV.fetch("AEOS_DEV_ADMIN_EMAIL", "admin@aeos.localhost")
  if Identity::Principal.exists?(email:)
    puts "Dev admin #{email} already exists"
  else
    credentials_file = Rails.root.join("tmp/dev-admin-credentials.txt")
    password = ENV["AEOS_DEV_ADMIN_PASSWORD"].presence || SecureRandom.base58(20)
    Identity::Bootstrap.create_admin!(enterprise:, email:, display_name: "Local Administrator", password:, actor: actor.("seed"))
    unless ENV["AEOS_DEV_ADMIN_PASSWORD"].present?
      FileUtils.mkdir_p(credentials_file.dirname)
      File.write(credentials_file, "email=#{email}\npassword=#{password}\n")
      File.chmod(0o600, credentials_file)
    end
    puts "Dev admin #{email} created (credentials: #{ENV['AEOS_DEV_ADMIN_PASSWORD'].present? ? 'from AEOS_DEV_ADMIN_PASSWORD' : credentials_file})"
  end
end
