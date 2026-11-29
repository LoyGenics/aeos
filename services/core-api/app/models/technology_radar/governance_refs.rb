module TechnologyRadar
  # Which active, non-deprecated registry standards name a technology or a task
  # type, and which role owns them (ADR-0028). Read from the released standard
  # versions of the enterprise; used for the governance factor of relevance and
  # for the target roles of Academy briefs.
  class GovernanceRefs
    def initialize(enterprise_id)
      @standards = Standards::RegistryItem.active.item_type_standard.where(enterprise_id:).includes(:current_version).filter_map do |item|
        content = item.current_version&.content
        next if content.nil? || content["deprecated"] == true

        { key: item.key, version: item.current_version.version, owner: content["owner"], applies_when: content["applies_when"] || {} }
      end.sort_by { _1[:key] }
    end

    # A GitHub-tracked toolchain is named owner/repo; standards name the repo ("ruby/ruby" -> "ruby").
    def self.technology_name(ecosystem, name)
      (ecosystem == "github" ? name.to_s.split("/").last : name).to_s.downcase
    end

    # [{ "standard_id", "version", "range", "owner" }] of standards whose applies_when.technologies name it.
    def for_technology(ecosystem, name)
      technology = self.class.technology_name(ecosystem, name)
      @standards.flat_map do |standard|
        Array(standard[:applies_when]["technologies"]).select { _1["name"].to_s.downcase == technology }.map do |tech|
          { "standard_id" => standard[:key], "version" => standard[:version], "range" => tech["range"], "owner" => standard[:owner] }
        end
      end
    end

    # Standards that apply to a task type (e.g. security_fix, dependency_update)
    # on the given technologies: a standard restricted to other technologies does
    # not apply. Risk levels and project types are not matched (not known here).
    def for_task_type(task_type, technologies: [])
      names = technologies.map(&:downcase)
      @standards.select do |standard|
        applies = standard[:applies_when]
        restricted = Array(applies["technologies"]).map { _1["name"].to_s.downcase }
        Array(applies["task_types"]).include?(task_type) && (restricted.empty? || restricted.intersect?(names))
      end.map { { "standard_id" => _1[:key], "version" => _1[:version], "owner" => _1[:owner] } }
    end
  end
end
