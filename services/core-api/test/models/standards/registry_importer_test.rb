require "test_helper"

module Standards
  class RegistryImporterTest < ActiveSupport::TestCase
    SNAPSHOT = Rails.configuration.x.aeos.organization_path.parent.join("governance/registry.snapshot.json")

    setup do
      @enterprise = Organizations::Enterprise.create!(key: "test-ent", name: "Test")
    end

    test "canonical JSON matches the shared Ruby/TypeScript test vector" do
      vector = JSON.parse(Rails.configuration.x.aeos.contracts_path.join("test-vectors/canonical-json.json").read(encoding: "UTF-8"))
      assert_equal vector["canonical"], Aeos::CanonicalJson.generate(vector["input"])
      assert_equal vector["digest"], Aeos::CanonicalJson.digest(vector["input"])
      assert_raises(ArgumentError) { Aeos::CanonicalJson.generate({ "ratio" => 0.5 }) }
    end

    test "imports the committed snapshot and records immutable versions" do
      result = import(SNAPSHOT)
      snapshot = JSON.parse(SNAPSHOT.read)

      assert_equal "applied", result.registry_import.outcome
      assert_equal snapshot["digest"], result.registry_import.digest
      assert_equal snapshot["items"].size, RegistryItem.where(enterprise: @enterprise).count
      standard = RegistryItem.find_by!(item_type: "standard", key: "STD-GEN-001")
      assert_equal "policy", standard.current_version.content["kind"]
      assert_raises(ActiveRecord::ReadOnlyRecord) { standard.current_version.update!(status: "tampered") }
      assert Governance::AuditEvent.exists?(action: "standards.registry_imported")
      outbox = Governance::OutboxEvent.find_by!(event_type: "standards.registry_imported")
      assert_nothing_raised { Aeos::Contracts.validate_event!(outbox.envelope) }
    end

    test "re-importing the same snapshot is a no-op" do
      import(SNAPSHOT)
      result = import(SNAPSHOT)

      assert_equal "unchanged", result.registry_import.outcome
      assert_equal 1, RegistryItem.find_by!(key: "STD-GEN-001").versions.count
    end

    test "rejects content changes without a version bump" do
      import(SNAPSHOT)
      path = modified_snapshot { |item| item["content"]["guidance"] << "Sneaky new rule." if item["key"] == "STD-RAILS-001" }

      error = assert_raises(RegistryImporter::InvalidSnapshot) { import(path) }
      assert_includes error.errors, "standard STD-RAILS-001@#{version_of('STD-RAILS-001')}: content changed without a version bump"
      assert_equal 1, RegistryImport.count
    end

    test "a version bump creates a new immutable version and keeps history" do
      import(SNAPSHOT)
      path = modified_snapshot do |item|
        next unless item["key"] == "STD-RAILS-001"

        item["content"]["guidance"] << "Prefer small controllers."
        item["content"]["version"] = item["version"] = "9.0.0"
      end
      result = import(path)

      item = RegistryItem.find_by!(key: "STD-RAILS-001")
      assert_equal 1, result.stats["standard_new_version"]
      assert_equal "9.0.0", item.current_version.version
      assert_equal 2, item.versions.count
    end

    test "rejects version downgrades" do
      import(modified_snapshot { |item| item["content"]["version"] = item["version"] = "9.0.0" if item["key"] == "STD-RAILS-001" })
      path = modified_snapshot { |item| item["content"]["version"] = item["version"] = "0.1.0" if item["key"] == "STD-RAILS-001" }

      error = assert_raises(RegistryImporter::InvalidSnapshot) { import(path) }
      assert_match(/lower than released 9.0.0/, error.message)
    end

    test "rejects downgrades back to an already-recorded older version" do
      import(SNAPSHOT)
      import(modified_snapshot { |item| item["content"]["version"] = item["version"] = "9.0.0" if item["key"] == "STD-RAILS-001" })

      assert_no_difference("RegistryImport.count") do
        error = assert_raises(RegistryImporter::InvalidSnapshot) { import(SNAPSHOT) }
        assert_match(/lower than released 9.0.0/, error.message)
      end
      assert_equal "9.0.0", RegistryItem.find_by!(key: "STD-RAILS-001").current_version.version
    end

    test "rejects prerelease downgrades after a final release" do
      import(modified_snapshot { |item| item["content"]["version"] = item["version"] = "1.0.0" if item["key"] == "STD-RAILS-001" })
      prerelease = modified_snapshot { |item| item["content"]["version"] = item["version"] = "1.0.0-1" if item["key"] == "STD-RAILS-001" }

      assert_no_difference("RegistryImport.count") do
        error = assert_raises(RegistryImporter::InvalidSnapshot) { import(prerelease) }
        assert_match(/lower than released 1.0.0/, error.message)
      end
      assert_equal "1.0.0", RegistryItem.find_by!(key: "STD-RAILS-001").current_version.version
    end

    test "rejects versions with leading zeros in core or numeric prerelease identifiers" do
      leading_zero_core = modified_snapshot { |item| item["content"]["version"] = item["version"] = "01.0.0" if item["key"] == "STD-RAILS-001" }
      error = assert_raises(RegistryImporter::InvalidSnapshot) { import(leading_zero_core) }
      assert error.errors.any? { _1.include?("STD-RAILS-001@01.0.0: invalid version") }

      leading_zero_pre = modified_snapshot { |item| item["content"]["version"] = item["version"] = "1.0.0-01" if item["key"] == "STD-RAILS-001" }
      error = assert_raises(RegistryImporter::InvalidSnapshot) { import(leading_zero_pre) }
      assert error.errors.any? { _1.include?("STD-RAILS-001@1.0.0-01: invalid version") }

      assert_equal 0, RegistryImport.count
    end

    test "enforces SemVer 2.0.0 prerelease precedence (1.0.0-1 < 1.0.0-alpha.1 < 1.0.0)" do
      pre_num = modified_snapshot { |item| item["content"]["version"] = item["version"] = "1.0.0-1" if item["key"] == "STD-RAILS-001" }
      pre_alpha = modified_snapshot { |item| item["content"]["version"] = item["version"] = "1.0.0-alpha.1" if item["key"] == "STD-RAILS-001" }
      release = modified_snapshot { |item| item["content"]["version"] = item["version"] = "1.0.0" if item["key"] == "STD-RAILS-001" }

      import(pre_num)
      assert_equal 1, import(pre_alpha).stats["standard_new_version"]

      assert_no_difference("RegistryImport.count") do
        error = assert_raises(RegistryImporter::InvalidSnapshot) { import(pre_num) }
        assert_match(/lower than released 1.0.0-alpha.1/, error.message)
      end

      assert_equal 1, import(release).stats["standard_new_version"]

      assert_no_difference("RegistryImport.count") do
        error = assert_raises(RegistryImporter::InvalidSnapshot) { import(pre_alpha) }
        assert_match(/lower than released 1.0.0/, error.message)
      end

      assert_operator RegistryImporter::SemVer.parse("1.0.0-2"), :<, RegistryImporter::SemVer.parse("1.0.0-10")
      assert_operator RegistryImporter::SemVer.parse("1.0.0-alpha"), :<, RegistryImporter::SemVer.parse("1.0.0-alpha.1")
    end

    test "retires items that disappear and reactivates them when they return" do
      import(SNAPSHOT)
      result = import(modified_snapshot(drop: "STD-RUST-002"))
      assert_equal 1, result.stats["standard_retired"]
      assert RegistryItem.find_by!(key: "STD-RUST-002").retired_at.present?

      import(SNAPSHOT)
      assert_nil RegistryItem.find_by!(key: "STD-RUST-002").retired_at
    end

    test "rejects tampered digests and invalid content" do
      tampered = JSON.parse(SNAPSHOT.read)
      tampered["items"].first["content"]["name"] = "Edited after digest"
      error = assert_raises(RegistryImporter::InvalidSnapshot) { import(write_json(tampered)) }
      assert error.errors.any? { _1.include?("digest does not match") }

      invalid = JSON.parse(SNAPSHOT.read)
      item = invalid["items"].find { _1["key"] == "STD-GEN-001" }
      item["content"]["kind"] = "suggestion"
      item["digest"] = Aeos::CanonicalJson.digest(item["content"])
      invalid["digest"] = Aeos::CanonicalJson.digest(invalid["items"])
      error = assert_raises(RegistryImporter::InvalidSnapshot) { import(write_json(invalid)) }
      assert error.errors.any? { _1.include?("STD-GEN-001") && _1.include?("/kind") }
    end

    test "rejects a denormalized status that disagrees with the content" do
      doc = JSON.parse(SNAPSHOT.read)
      doc["items"].find { _1["key"] == "STD-GEN-001" }["status"] = "enforced"
      error = assert_raises(RegistryImporter::InvalidSnapshot) { import(write_json(doc)) }
      assert error.errors.any? { _1.include?("STD-GEN-001") && _1.include?("does not match its content") }
    end

    private

    def import(path)
      RegistryImporter.call(path:, enterprise: @enterprise, actor: system_actor)
    end

    def version_of(key)
      JSON.parse(SNAPSHOT.read)["items"].find { _1["key"] == key }["version"]
    end

    # Copies the snapshot, applies the block to every item, and recomputes digests
    # (as @aeos/standards would) so only the intended change is under test.
    def modified_snapshot(drop: nil)
      doc = JSON.parse(SNAPSHOT.read)
      doc["items"].reject! { _1["key"] == drop } if drop
      doc["items"].each do |item|
        yield item if block_given?
        item["digest"] = Aeos::CanonicalJson.digest(item["content"])
      end
      doc["digest"] = Aeos::CanonicalJson.digest(doc["items"])
      write_json(doc)
    end

    def write_json(doc)
      file = Tempfile.new([ "snapshot", ".json" ])
      file.write(JSON.generate(doc))
      file.flush
      (@tempfiles ||= []) << file
      file.path
    end
  end
end
