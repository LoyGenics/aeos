module Standards
  # Imports a registry snapshot (aeos.registry-snapshot/v1) produced by
  # @aeos/standards and records immutable item versions.
  #
  # Guarantees (all checked before any write; the import is one transaction):
  # - the snapshot validates against its JSON Schema, and every item's content
  #   validates against its own schema (standard / skill / golden path);
  # - the snapshot digest and every item digest are recomputed with
  #   Aeos::CanonicalJson and must match (tampering or a Ruby/TS mismatch fails);
  # - a content change without a version bump is rejected;
  # - a version lower than the current one is rejected;
  # - items missing from the snapshot are retired, never deleted.
  class RegistryImporter
    SNAPSHOT_SCHEMA = "governance/registry-snapshot.v1.schema.json".freeze
    CONTENT_SCHEMAS = {
      "standard" => [ "governance/standards-registry.v1.schema.json", "#/$defs/standard" ],
      "skill" => [ "governance/skill.v1.schema.json", nil ],
      "golden_path" => [ "governance/golden-path.v1.schema.json", nil ]
    }.freeze

    class InvalidSnapshot < StandardError
      attr_reader :errors

      def initialize(errors)
        @errors = Array(errors)
        super("invalid registry snapshot: #{@errors.first(5).join('; ')}")
      end
    end

    # Strict SemVer 2.0.0 (core + optional prerelease) parser and comparator.
    # Rejects leading zeros on numeric core and prerelease identifiers and
    # implements SemVer 2.0.0 §11 precedence rules (unlike Gem::Version).
    class SemVer
      include Comparable

      FORMAT = /\A(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?\z/
      NUMERIC = /\A\d+\z/

      attr_reader :core, :prerelease

      def self.parse(value)
        return unless value.is_a?(String)

        match = FORMAT.match(value)
        return unless match

        core = [ match[1].to_i, match[2].to_i, match[3].to_i ]
        prerelease = match[4] ? match[4].split(".").map { |id| NUMERIC.match?(id) ? id.to_i : id } : []
        new(core, prerelease)
      end

      def initialize(core, prerelease)
        @core = core
        @prerelease = prerelease
      end

      def <=>(other)
        return nil unless other.is_a?(SemVer)

        core_cmp = core <=> other.core
        return core_cmp unless core_cmp.zero?
        return 0 if prerelease.empty? && other.prerelease.empty?
        return 1 if prerelease.empty?
        return -1 if other.prerelease.empty?

        [ prerelease.length, other.prerelease.length ].min.times do |i|
          cmp = compare_identifier(prerelease[i], other.prerelease[i])
          return cmp unless cmp.zero?
        end
        prerelease.length <=> other.prerelease.length
      end

      private

      def compare_identifier(left, right)
        if left.is_a?(Integer) && right.is_a?(Integer)
          left <=> right
        elsif left.is_a?(Integer)
          -1
        elsif right.is_a?(Integer)
          1
        else
          left <=> right
        end
      end
    end

    Result = Data.define(:registry_import, :stats)

    def self.call(path:, enterprise:, actor:)
      new(path:, enterprise:, actor:).call
    end

    def initialize(path:, enterprise:, actor:)
      @path = Pathname(path)
      @enterprise = enterprise
      @actor = actor
      @now = Time.current
      @stats = Hash.new(0)
    end

    def call
      snapshot = parse
      Current.correlation_id ||= SecureRandom.uuid

      ApplicationRecord.transaction do
        items = Standards::RegistryItem.where(enterprise: @enterprise).includes(:current_version, :versions).index_by { [ _1.item_type, _1.key ] }
        plan = plan_changes(snapshot, items)
        registry_import = Standards::RegistryImport.create!(
          enterprise: @enterprise, registry_version: snapshot["registry_version"], digest: snapshot["digest"],
          outcome: plan[:changed] ? "applied" : "unchanged", stats: {}, source_path: display_path,
          imported_by_principal_id: @actor.principal_id, correlation_id: Current.correlation_id
        )
        apply(plan, items, registry_import)
        stats = @stats.sort.to_h
        registry_import.update_columns(stats:)
        data = { registry_import_id: registry_import.id, registry_version: registry_import.registry_version,
                 digest: registry_import.digest, outcome: registry_import.outcome, stats: }
        Governance::AuditEvent.record!(enterprise: @enterprise, action: "standards.registry_imported", actor: @actor,
                                       subject: registry_import, subject_key: "registry@#{registry_import.registry_version}", data:)
        Governance::Events.publish!(event_type: "standards.registry_imported", enterprise: @enterprise,
                                    subject: registry_import, data:, actor: @actor)
        Result.new(registry_import:, stats:)
      end
    end

    private

    def parse
      document = JSON.parse(@path.read(encoding: "UTF-8"))
      Aeos::Contracts.validate!(SNAPSHOT_SCHEMA, document)
      errors = []
      digest = Aeos::CanonicalJson.digest(document["items"])
      errors << "snapshot digest #{document['digest']} does not match its items (#{digest})" unless digest == document["digest"]
      seen = Set.new
      document["items"].each do |item|
        label = "#{item['type']} #{item['key']}@#{item['version']}"
        errors << "duplicate #{item['type']} #{item['key']}" unless seen.add?([ item["type"], item["key"] ])
        errors << "#{label}: digest does not match its content" unless Aeos::CanonicalJson.digest(item["content"]) == item["digest"]
        errors.concat(content_errors(item).map { "#{label}: #{_1}" })
        errors << "#{label}: status #{item['status'].inspect} does not match its content" unless item["status"] == declared_status(item)
        errors << "#{label}: version does not match its content" unless item["version"] == declared_version(item)
        errors << "#{label}: invalid version" unless SemVer.parse(item["version"])
      end
      raise InvalidSnapshot, errors if errors.any?

      document
    rescue JSON::ParserError => e
      raise InvalidSnapshot, "JSON: #{e.message}"
    rescue Aeos::Contracts::ValidationError => e
      raise InvalidSnapshot, e.errors
    end

    # The snapshot's denormalized status/version must equal what the content
    # declares, so badges, filters and counts can never disagree.
    def declared_status(item)
      item["type"] == "standard" ? item.dig("content", "verification_status") : item.dig("content", "manifest", "status")
    end

    def declared_version(item)
      item["type"] == "standard" ? item.dig("content", "version") : item.dig("content", "manifest", "version")
    end

    def content_errors(item)
      schema_name, pointer = CONTENT_SCHEMAS.fetch(item["type"])
      schema = Aeos::Contracts.schema(schema_name)
      schema = schema.ref(pointer) if pointer
      document = item["type"] == "standard" ? item["content"] : item.dig("content", "manifest")
      schema.validate(document).map { |e| "#{e['data_pointer'].presence || '/'} #{e['error']}" }
    end

    # Decides every create / new-version / unchanged / retire action and
    # rejects forbidden ones before anything is written.
    def plan_changes(snapshot, items)
      errors = []
      actions = snapshot["items"].filter_map do |entry|
        plan_item(entry, items[[ entry["type"], entry["key"] ]], errors)
      end
      raise InvalidSnapshot, errors if errors.any?

      present = snapshot["items"].map { [ _1["type"], _1["key"] ] }.to_set
      retirements = items.values.select { _1.retired_at.nil? && !present.include?([ _1.item_type, _1.key ]) }
      { actions:, retirements:, changed: actions.any? { _1[:action] != :unchanged } || retirements.any? }
    end

    def plan_item(entry, item, errors)
      return { action: :create, entry: } if item.nil?

      label = "#{entry['type']} #{entry['key']}"
      if item.current_version
        cmp = semver(entry["version"]) <=> semver(item.current_version.version)
        if cmp.negative?
          errors << "#{label}: version #{entry['version']} is lower than released #{item.current_version.version}"
          return nil
        elsif cmp.zero?
          if entry["version"] != item.current_version.version
            errors << "#{label}: version #{entry['version']} matches released #{item.current_version.version}"
            return nil
          end
          errors << "#{label}@#{entry['version']}: content changed without a version bump" if item.current_version.digest != entry["digest"]
          return { action: item.retired_at ? :reactivate : :unchanged, entry:, item: }
        end
      end

      if (existing = item.versions.find { _1.version == entry["version"] })
        errors << "#{label}@#{entry['version']}: content changed without a version bump" if existing.digest != entry["digest"]
        { action: item.retired_at ? :reactivate : :unchanged, entry:, item: }
      else
        { action: :new_version, entry:, item: }
      end
    end

    def apply(plan, items, registry_import)
      plan[:actions].each do |action|
        entry = action[:entry]
        case action[:action]
        when :create
          item = Standards::RegistryItem.create!(enterprise: @enterprise, item_type: entry["type"], key: entry["key"])
          item.update!(current_version: create_version(item, entry, registry_import))
          @stats["#{entry['type']}_created"] += 1
        when :new_version
          action[:item].update!(current_version: create_version(action[:item], entry, registry_import), retired_at: nil)
          @stats["#{entry['type']}_new_version"] += 1
        when :reactivate
          action[:item].update!(retired_at: nil)
          @stats["#{entry['type']}_reactivated"] += 1
        else
          @stats["#{entry['type']}_unchanged"] += 1
        end
      end
      plan[:retirements].each do |item|
        item.update!(retired_at: @now)
        @stats["#{item.item_type}_retired"] += 1
      end
    end

    def create_version(item, entry, registry_import)
      Standards::RegistryItemVersion.create!(
        enterprise: @enterprise, registry_item: item, registry_import:, version: entry["version"],
        digest: entry["digest"], status: entry["status"], content: entry["content"]
      )
    end

    def semver(string)
      SemVer.parse(string) || raise(InvalidSnapshot, "invalid version #{string.inspect}")
    end

    def display_path
      @path.expand_path.to_s.delete_prefix("#{Rails.configuration.x.aeos.organization_path.parent}/")
    end
  end
end
