require "digest"
require "yaml"

module Organizations
  # Reconciles the database with an organization blueprint file
  # (aeos.org-blueprint/v1).
  #
  # Properties:
  # - Validated: JSON Schema (packages/contracts) + semantic checks, before any write.
  # - Idempotent: re-importing the same blueprint produces no changes and an
  #   `unchanged` import record.
  # - Historical: rows that disappear from the blueprint are retired (never
  #   deleted); reporting lines and capability ownerships are closed; every
  #   structural change is recorded as an Organizations::ChangeEvent.
  # - Scoped: only rows managed by this blueprint key are touched, so units or
  #   positions created later by Organization Change Proposals are preserved.
  # - Atomic: one transaction, including the audit record and outbox event.
  #
  # Cross-context note: blueprint import is an Organizations process that
  # coordinates Workforce structure (roles, positions, reporting lines) and
  # Capabilities ownership. It never creates agents — staffing is the separate
  # Workforce::InitialStaffing step.
  class BlueprintImporter
    SCHEMA = "organization/org-blueprint.v1.schema.json".freeze
    ROLE_TITLE_OVERRIDES = { "company-ceo" => "Company CEO" }.freeze

    class InvalidBlueprint < StandardError
      attr_reader :errors

      def initialize(errors)
        @errors = Array(errors)
        super("invalid blueprint: #{@errors.first(5).join('; ')}")
      end
    end

    Result = Data.define(:blueprint_import, :stats)

    def self.call(path:, actor:)
      new(path:, actor:).call
    end

    def initialize(path:, actor:)
      @path = Pathname(path)
      @actor = actor
      @now = Time.current
      @stats = Hash.new(0)
      @changes = []
    end

    def call
      raw = @path.binread
      @source_sha256 = Digest::SHA256.hexdigest(raw)
      doc = parse(raw)
      @blueprint_key = doc.fetch("key")
      desired = DesiredState.build(doc)
      validate_semantics!(desired)

      Current.correlation_id ||= SecureRandom.uuid

      ApplicationRecord.transaction do
        @enterprise = upsert_enterprise(doc.fetch("enterprise"))
        load_existing
        reconcile_roles(desired)
        reconcile_companies(desired)
        reconcile_units(desired)
        reconcile_positions(desired)
        reconcile_heads(desired)
        retire_missing(desired)
        reconcile_reporting_lines(desired)
        reconcile_capabilities(desired)
        finish(doc)
      end
    end

    private

    # ---------------------------------------------------------------- parsing

    def parse(raw)
      doc = YAML.safe_load(raw.force_encoding("UTF-8"), aliases: false)
      raise InvalidBlueprint, "document must be a mapping" unless doc.is_a?(Hash)

      Aeos::Contracts.validate!(SCHEMA, doc)
    rescue Psych::Exception => e
      raise InvalidBlueprint, "YAML: #{e.message}"
    rescue Aeos::Contracts::ValidationError => e
      raise InvalidBlueprint, e.errors
    end

    def validate_semantics!(desired)
      errors = []
      dupes = ->(keys) { keys.tally.select { |_, n| n > 1 }.keys }
      errors += dupes.(desired.companies.map { _1[:key] }).map { "duplicate company key #{_1}" }
      errors += dupes.(desired.units.map { _1[:key] }).map { "duplicate org unit key #{_1}" }
      errors += dupes.(desired.positions.map { _1[:key] }).map { "duplicate position key #{_1}" }

      position_units = desired.positions.to_h { [ _1[:key], _1[:unit_key] ] }
      units = desired.units.index_by { _1[:key] }
      desired.heads.each do |unit_key, position_key|
        head_unit = position_units[position_key]
        if head_unit.nil?
          errors << "head of #{unit_key} references unknown position #{position_key}"
          next
        end
        chain = []
        node = units[unit_key]
        while node
          chain << node[:key]
          node = units[node[:parent_key]]
        end
        errors << "head #{position_key} of #{unit_key} must belong to the unit or an ancestor" unless chain.include?(head_unit)
      end
      raise InvalidBlueprint, errors if errors.any?
    end

    # ---------------------------------------------------------------- loading

    def upsert_enterprise(attrs)
      enterprise = Enterprise.find_or_initialize_by(key: attrs.fetch("key"))
      enterprise.name = attrs.fetch("name")
      enterprise.save! if enterprise.new_record? || enterprise.changed?
      enterprise
    end

    def load_existing
      @roles = Workforce::Role.where(enterprise: @enterprise).index_by(&:key)
      @companies = Company.where(enterprise: @enterprise).index_by(&:key)
      @units = OrgUnit.where(enterprise: @enterprise).index_by(&:key)
      @positions = Workforce::Position.where(enterprise: @enterprise).index_by(&:key)
      @capabilities = Capabilities::Capability.where(enterprise: @enterprise).index_by(&:key)
    end

    # ---------------------------------------------------------- reconciliation

    def reconcile_roles(desired)
      desired.roles.each do |key, title|
        next if @roles.key?(key) # titles of existing roles are owned by the role catalog

        role = Workforce::Role.create!(enterprise: @enterprise, key:, title: ROLE_TITLE_OVERRIDES.fetch(key, title), source: "blueprint")
        @roles[key] = role
        @stats["roles_created"] += 1
      end
    end

    def reconcile_companies(desired)
      desired.companies.each do |attrs|
        parent = attrs[:parent_key] && @companies.fetch(attrs[:parent_key])
        values = attrs.except(:key, :parent_key).merge(parent_company_id: parent&.id)
        @companies[attrs[:key]] = upsert_lifecycle(Company, @companies, attrs[:key], values, stat: "companies")
      end
    end

    def reconcile_units(desired)
      desired.units.each do |attrs|
        company = @companies.fetch(attrs[:company_key])
        parent = attrs[:parent_key] && @units.fetch(attrs[:parent_key])
        values = attrs.except(:key, :company_key, :parent_key).merge(company_id: company.id, parent_id: parent&.id)
        @units[attrs[:key]] = upsert_lifecycle(OrgUnit, @units, attrs[:key], values, stat: "org_units")
      end
    end

    def reconcile_positions(desired)
      desired.positions.each do |attrs|
        values = {
          org_unit_id: @units.fetch(attrs[:unit_key]).id,
          role_id: @roles.fetch(attrs[:role_key]).id,
          title: attrs[:title],
          sort_order: attrs[:sort_order]
        }
        @positions[attrs[:key]] = upsert_lifecycle(Workforce::Position, @positions, attrs[:key], values, stat: "positions")
      end
    end

    def reconcile_heads(desired)
      desired.units.each do |attrs|
        unit = @units.fetch(attrs[:key])
        head_key = desired.heads[attrs[:key]]
        head_id = head_key && @positions.fetch(head_key).id
        next if unit.head_position_id == head_id

        before = { "head_position_id" => unit.head_position_id }
        unit.update!(head_position_id: head_id)
        record_change("org_unit.head_changed", unit, before:, after: { "head_position_id" => head_id, "head_position_key" => head_key })
      end
    end

    def retire_missing(desired)
      keep_units = desired.units.map { _1[:key] }.to_set
      keep_positions = desired.positions.map { _1[:key] }.to_set
      keep_companies = desired.companies.map { _1[:key] }.to_set

      @positions.each_value do |position|
        next unless managed?(position) && !position.ended? && !keep_positions.include?(position.key)

        Workforce::PositionAssignment.current.where(position:).find_each { _1.end!(at: @now) }
        retire(position, stat: "positions")
      end
      @units.each_value do |unit|
        next unless managed?(unit) && !unit.ended? && !keep_units.include?(unit.key)

        unit.update!(head_position_id: nil) if unit.head_position_id
        Capabilities::Ownership.current.where(org_unit: unit).update_all(valid_to: @now)
        retire(unit, stat: "org_units")
      end
      @companies.each_value do |company|
        next unless managed?(company) && !company.ended? && !keep_companies.include?(company.key)

        retire(company, stat: "companies")
      end
    end

    def reconcile_reporting_lines(desired)
      current = Workforce::ReportingLine.current.solid.where(enterprise: @enterprise).index_by(&:position_id)
      desired_lines = desired.reporting_lines

      desired_lines.each do |position_key, (manager_key, basis)|
        position = @positions.fetch(position_key)
        manager = @positions.fetch(manager_key)
        existing = current.delete(position.id)
        if existing&.manager_position_id == manager.id
          @stats["reporting_lines_unchanged"] += 1
          next
        end

        existing&.close!(at: @now)
        Workforce::ReportingLine.create!(enterprise: @enterprise, position:, manager_position: manager, relation: "solid", basis:, valid_from: @now)
        record_change("reporting_line.changed", position,
                      before: { "manager_position_id" => existing&.manager_position_id },
                      after: { "manager_position_id" => manager.id, "manager_position_key" => manager_key, "basis" => basis })
        @stats[existing ? "reporting_lines_changed" : "reporting_lines_created"] += 1
      end

      # Remaining current lines belong to positions without a desired manager
      # (retired, or now at the top). Close those the blueprint manages.
      positions_by_id = @positions.values.index_by(&:id)
      current.each_value do |line|
        position = positions_by_id[line.position_id]
        next unless position && managed?(position)

        line.close!(at: @now)
        record_change("reporting_line.closed", position, before: { "manager_position_id" => line.manager_position_id }, after: nil)
        @stats["reporting_lines_closed"] += 1
      end
    end

    def reconcile_capabilities(desired)
      current_owners = Capabilities::Ownership.current.where(enterprise: @enterprise).group_by(&:capability_id)

      desired.capabilities.each do |attrs|
        capability = @capabilities[attrs[:key]]
        values = { name: attrs[:name], description: attrs[:description], source: "blueprint unit mandate", blueprint_key: @blueprint_key }
        if capability.nil?
          capability = Capabilities::Capability.create!(values.merge(enterprise: @enterprise, key: attrs[:key], taxonomy_status: "provisional"))
          @capabilities[attrs[:key]] = capability
          record_change("capability.created", capability, before: nil, after: values.stringify_keys)
          @stats["capabilities_created"] += 1
        else
          changed = values.reject { |k, v| capability.public_send(k) == v }
          if changed.any?
            before = changed.keys.to_h { [ _1.to_s, capability.public_send(_1) ] }
            capability.update!(changed)
            record_change("capability.updated", capability, before:, after: changed.stringify_keys)
            @stats["capabilities_updated"] += 1
          end
        end

        owner_unit = @units.fetch(attrs[:owner_unit_key])
        owners = current_owners.fetch(capability.id, [])
        next if owners.any? { _1.org_unit_id == owner_unit.id && _1.owner? }

        owners.select(&:owner?).each { _1.update!(valid_to: @now) }
        Capabilities::Ownership.create!(enterprise: @enterprise, capability:, org_unit: owner_unit, accountability: "owner", valid_from: @now)
        record_change("capability.ownership_changed", capability, before: { "owner_unit_ids" => owners.map(&:org_unit_id) }, after: { "owner_unit_key" => owner_unit.key })
      end
    end

    # ----------------------------------------------------------------- helpers

    def managed?(record)
      record.blueprint_key == @blueprint_key
    end

    def upsert_lifecycle(model, index, key, values, stat:)
      record = index[key]
      if record.nil?
        record = model.create!(values.merge(enterprise: @enterprise, key:, blueprint_key: @blueprint_key, lifecycle_state: "active", activated_at: @now))
        record_change("#{subject_name(model)}.created", record, before: nil, after: values.stringify_keys)
        @stats["#{stat}_created"] += 1
        return record
      end

      changed = values.reject { |attr, value| record.public_send(attr) == value }
      reactivate = record.ended?
      if changed.empty? && !reactivate && managed?(record)
        @stats["#{stat}_unchanged"] += 1
        return record
      end

      before = changed.keys.to_h { [ _1.to_s, record.public_send(_1) ] }
      extra = { blueprint_key: @blueprint_key }
      extra.merge!(lifecycle_state: "active", retired_at: nil, activated_at: @now) if reactivate
      record.update!(changed.merge(extra))
      record_change("#{subject_name(model)}.#{reactivate ? 'reactivated' : 'updated'}", record, before:, after: changed.stringify_keys)
      @stats["#{stat}_#{reactivate ? 'reactivated' : 'updated'}"] += 1
      record
    end

    def retire(record, stat:)
      record.update!(lifecycle_state: "retired", retired_at: @now)
      record_change("#{subject_name(record.class)}.retired", record, before: { "lifecycle_state" => "active" }, after: { "lifecycle_state" => "retired" })
      @stats["#{stat}_retired"] += 1
    end

    def subject_name(model)
      model.name.demodulize.underscore
    end

    def record_change(change_type, subject, before:, after:)
      @changes << {
        enterprise_id: @enterprise.id, change_type:, subject_type: subject.class.name, subject_id: subject.id,
        subject_key: subject.key, before:, after:, correlation_id: Current.correlation_id, occurred_at: @now
      }
    end

    def finish(doc)
      outcome = @changes.empty? && @stats.keys.none? { _1.end_with?("_created") } ? "unchanged" : "applied"
      stats = @stats.merge("change_events" => @changes.size).sort.to_h
      blueprint_import = BlueprintImport.create!(
        enterprise: @enterprise, blueprint_key: @blueprint_key, version: doc.fetch("version"), status: doc.fetch("status"),
        source_sha256: @source_sha256, source_path: display_path, outcome:, stats:,
        imported_by_principal_id: @actor.principal_id, correlation_id: Current.correlation_id
      )
      ChangeEvent.insert_all!(@changes.map { _1.merge(blueprint_import_id: blueprint_import.id) }) if @changes.any?

      data = {
        blueprint_import_id: blueprint_import.id, blueprint_key: @blueprint_key, version: blueprint_import.version,
        status: blueprint_import.status, source_sha256: @source_sha256, outcome:, stats:
      }
      Governance::AuditEvent.record!(enterprise: @enterprise, action: "organization.blueprint_imported", actor: @actor,
                                     subject: blueprint_import, subject_key: "#{@blueprint_key}@#{blueprint_import.version}", data:)
      Governance::Events.publish!(event_type: "organization.blueprint_imported", enterprise: @enterprise,
                                  subject: blueprint_import, data:, actor: @actor)
      Result.new(blueprint_import:, stats:)
    end

    def display_path
      root = Rails.configuration.x.aeos.organization_path.parent
      @path.expand_path.to_s.delete_prefix("#{root}/")
    end
  end
end
