# Builds organization data through the real importers so tests exercise the
# same code paths as production seeds.
module AeosTestData
  SMALL_BLUEPRINT = Rails.root.join("test/fixtures/files/blueprints/small.v1.yaml")
  REAL_BLUEPRINT = Rails.configuration.x.aeos.organization_path.join("blueprints/aeos-org-blueprint.v0.3.0.yaml")
  ROLE_CATALOG = Rails.configuration.x.aeos.organization_path.join("roles/role-catalog.v1.yaml")
  TEST_PASSWORD = "correct-horse-battery-staple"

  def system_actor = Governance::Actor.system("test")

  def import_blueprint(path = SMALL_BLUEPRINT)
    Organizations::BlueprintImporter.call(path:, actor: system_actor)
  end

  # Imports the small blueprint, applies the role catalog and staffs positions.
  def build_small_enterprise
    result = import_blueprint
    enterprise = result.blueprint_import.enterprise
    Workforce::RoleCatalogImporter.call(path: ROLE_CATALOG, enterprise:, actor: system_actor)
    Workforce::InitialStaffing.call(enterprise:, actor: system_actor)
    enterprise
  end

  def create_human(enterprise, email:, grants: [], password: TEST_PASSWORD)
    principal = Identity::Principal.create!(enterprise:, kind: "human", email:, display_name: email.split("@").first, password:)
    grants.each do |role, company_key|
      company = company_key && Organizations::Company.find_by!(enterprise:, key: company_key)
      Identity::AccessGrant.create!(enterprise:, principal:, role: role.to_s, company:)
    end
    principal
  end

  # Writes a modified copy of a blueprint; the block receives the parsed hash.
  def modified_blueprint(path = SMALL_BLUEPRINT)
    doc = YAML.safe_load(File.read(path, encoding: "UTF-8"))
    yield doc
    file = Tempfile.new([ "blueprint", ".yaml" ])
    file.write(doc.to_yaml)
    file.flush
    @tempfiles = (@tempfiles || []) << file
    file.path
  end
end
