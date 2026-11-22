module Api
  module V1
    # Shapes for /api/v1/registry/* (packages/contracts/openapi/core-api.v1.yaml).
    module StandardsSerializer
      module_function

      def versions(item)
        item.versions.sort_by(&:created_at).reverse.map do |v|
          { version: v.version, digest: v.digest, status: v.status, released_at: v.created_at.iso8601 }
        end
      end

      def base(item)
        version = item.current_version
        { key: item.key, version: version.version, status: version.status, digest: version.digest,
          retired: item.retired_at.present?, versions: versions(item) }
      end

      def standard(item)
        content = item.current_version.content
        base(item).merge(
          kind: content["kind"], name: content["name"], description: content["description"], domain: content["domain"],
          applies_when: content["applies_when"], guidance: content["guidance"], sources: content["sources"],
          owner: content["owner"], quality_checks: content["quality_checks"], deprecated: content["deprecated"]
        )
      end

      def skill(item)
        manifest = item.current_version.content["manifest"]
        evaluation = manifest["evaluation"]
        base(item).merge(
          title: manifest["title"], description: manifest["description"], trust: manifest["trust"],
          owner_role: manifest["owner_role"], applies_when: manifest["applies_when"],
          evaluation: { method: evaluation["method"], evaluator: evaluation["evaluator"],
                        case_count: evaluation["cases"].size, evidence_count: evaluation["evidence"].size },
          files: item.current_version.content["files"].map { _1["path"] }
        )
      end

      def golden_path(item)
        manifest = item.current_version.content["manifest"]
        base(item).merge(
          title: manifest["title"], description: manifest["description"], project_type: manifest["project_type"],
          technologies: manifest["technologies"], standards: manifest["standards"],
          verification: manifest["verification"].map do |check|
            { description: check["description"], command: check["command"], env: check.fetch("env", {}),
              timeout_seconds: check["timeout_seconds"] }
          end
        )
      end

      def summary(registry_import, counts)
        {
          registry_version: registry_import&.registry_version, digest: registry_import&.digest,
          imported_at: registry_import&.created_at&.iso8601, outcome: registry_import&.outcome,
          imported_by: registry_import && (registry_import.imported_by&.display_name || "system"),
          counts:
        }
      end
    end
  end
end
