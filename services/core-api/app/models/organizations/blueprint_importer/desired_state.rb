module Organizations
  class BlueprintImporter
    # Normalizes a validated blueprint document into flat, ordered lists that the
    # importer reconciles against the database. Pure: no database access.
    class DesiredState
      attr_reader :companies, :units, :positions, :heads, :roles, :capabilities, :reporting_lines

      def self.build(doc)
        new(doc).tap(&:build)
      end

      def initialize(doc)
        @doc = doc
        @companies = []
        @units = []      # parent-first order
        @positions = []
        @heads = {}      # unit_key => position_key
        @roles = {}      # role_key => first title seen
        @capabilities = []
      end

      def build
        build_holding(@doc.fetch("holding"))
        @doc.fetch("companies").each { build_company(_1) }
        @reporting_lines = derive_reporting_lines
        self
      end

      private

      def build_holding(holding)
        root = holding.fetch("root_unit")
        @holding_key = holding.fetch("key")
        @holding_root_key = root.fetch("key")
        @companies << { key: @holding_key, kind: "holding", parent_key: nil, number: nil, name: holding.fetch("name"),
                        short_name: holding.fetch("name"), category: nil, color: nil, localized_names: {} }
        add_unit(key: @holding_root_key, company_key: @holding_key, parent_key: nil, kind: "company_root", name: root.fetch("name"))
        add_position(holding.fetch("head"), unit_key: @holding_root_key, sort_order: 0)
        @heads[@holding_root_key] = holding.dig("head", "key")

        holding.fetch("executive_domains").each_with_index do |domain, i|
          add_unit(key: domain.fetch("key"), company_key: @holding_key, parent_key: @holding_root_key, kind: "executive_domain",
                   code: domain.fetch("code"), sort_order: i, name: domain.fetch("name"), color: domain["color"])
          apply_head(domain.fetch("key"), domain.fetch("head"))

          domain.fetch("offices").each_with_index do |office, j|
            add_unit(key: office.fetch("key"), company_key: @holding_key, parent_key: domain.fetch("key"), kind: "office",
                     sort_order: j, name: office.fetch("name"), mandate: office["mandate"])
            apply_head(office.fetch("key"), office["head"]) if office["head"]
            add_positions(office.fetch("positions"), office.fetch("key"))
            add_capability(office)
          end
        end
      end

      def build_company(company)
        key = company.fetch("key")
        root = company["root_unit"] || { "key" => key, "name" => company.fetch("name") }
        @companies << { key:, kind: "subsidiary", parent_key: @holding_key, number: company["number"], name: company.fetch("name"),
                        short_name: company.fetch("short_name"), category: company["category"], color: company["color"],
                        localized_names: company.fetch("localized_names", {}) }
        add_unit(key: root.fetch("key"), company_key: key, parent_key: nil, kind: "company_root", name: root.fetch("name"),
                 color: company["color"])
        add_position(company.fetch("ceo"), unit_key: root.fetch("key"), sort_order: 0)
        @heads[root.fetch("key")] = company.dig("ceo", "key")
        company.fetch("leadership").each_with_index { |p, i| add_position(p, unit_key: root.fetch("key"), sort_order: i + 1) }

        company.fetch("departments").each_with_index do |dept, i|
          add_unit(key: dept.fetch("key"), company_key: key, parent_key: root.fetch("key"), kind: "department",
                   number: dept["number"], sort_order: i, name: dept.fetch("name"), mandate: dept["mandate"])
          add_positions(dept.fetch("positions"), dept.fetch("key"))
          add_capability(dept)
        end
      end

      def add_unit(key:, company_key:, parent_key:, kind:, name:, code: nil, number: nil, sort_order: 0, mandate: nil, color: nil)
        @units << { key:, company_key:, parent_key:, kind:, code:, number:, sort_order:, name:, mandate:, color: }
      end

      def apply_head(unit_key, head)
        if head.key?("ref")
          @heads[unit_key] = head.fetch("ref")
        else
          add_position(head, unit_key:, sort_order: 0)
          @heads[unit_key] = head.fetch("key")
        end
      end

      def add_positions(list, unit_key)
        offset = @positions.count { _1[:unit_key] == unit_key }
        list.each_with_index { |p, i| add_position(p, unit_key:, sort_order: i + offset) }
      end

      def add_position(position, unit_key:, sort_order:)
        @positions << { key: position.fetch("key"), unit_key:, role_key: position.fetch("role"), title: position.fetch("title"), sort_order: }
        @roles[position.fetch("role")] ||= position.fetch("title")
      end

      def add_capability(unit)
        @capabilities << { key: unit.fetch("key"), name: unit.fetch("name"), description: unit["mandate"], owner_unit_key: unit.fetch("key") }
      end

      # position_key => [manager_position_key, basis]
      #
      # Rule: a position reports to the head of its own unit; a unit head reports
      # to the nearest head above its unit. Subsidiary CEOs report to the head of
      # the holding (stated by the blueprint model, basis "blueprint"); all other
      # lines are derived from the unit hierarchy (basis "derived").
      def derive_reporting_lines
        units = @units.index_by { _1[:key] }
        root_keys = @units.select { _1[:kind] == "company_root" }.map { _1[:key] }.to_set
        lines = {}

        @positions.each do |position|
          unit = units.fetch(position[:unit_key])
          node = @heads[unit[:key]] == position[:key] ? units[unit[:parent_key]] : unit
          manager = nil
          while node
            head = @heads[node[:key]]
            if head && head != position[:key]
              manager = head
              break
            end
            node = units[node[:parent_key]]
          end

          if manager
            lines[position[:key]] = [ manager, "derived" ]
          elsif root_keys.include?(unit[:key]) && unit[:key] != @holding_root_key
            lines[position[:key]] = [ @heads.fetch(@holding_root_key), "blueprint" ]
          end
        end
        lines
      end
    end
  end
end
