module Api
  module V1
    # Read API for the Standards & Skills registry (Milestone 2).
    class RegistryController < BaseController
      def show
        authorize Standards::RegistryItem, :index?
        items = active_items.to_a
        standards = items.select(&:item_type_standard?).map { _1.current_version.content }
        statuses = items.select(&:item_type_standard?).map { _1.current_version.status }
        latest = Standards::RegistryImport.where(enterprise: current_principal.enterprise).includes(:imported_by).order(created_at: :desc).first
        counts = {
          standards: standards.size,
          policies: standards.count { _1["kind"] == "policy" },
          rules: standards.count { _1["kind"] == "rule" },
          enforced: statuses.count("enforced"),
          documented: statuses.count("documented"),
          proposed: statuses.count("proposed"),
          skills: items.count(&:item_type_skill?),
          golden_paths: items.count(&:item_type_golden_path?)
        }
        render json: { data: StandardsSerializer.summary(latest, counts) }
      end

      def standards
        authorize Standards::RegistryItem, :index?
        items = active_items.item_type_standard.to_a.map { |item| [ item, item.current_version.content ] }
        items.select! { |_, c| c["kind"] == params[:kind] } if params[:kind].present?
        items.select! { |item, _| item.current_version.status == params[:status] } if params[:status].present?
        items.select! { |_, c| c["domain"] == params[:domain] } if params[:domain].present?
        if params[:q].present?
          term = params[:q].to_s.downcase.first(100)
          items.select! { |item, c| [ item.key, c["name"], c["description"] ].any? { _1.to_s.downcase.include?(term) } }
        end
        render json: { data: items.sort_by { |item, c| [ c["kind"] == "policy" ? 0 : 1, item.key ] }.map { StandardsSerializer.standard(_1.first) } }
      end

      def skills
        authorize Standards::RegistryItem, :index?
        render json: { data: active_items.item_type_skill.order(:key).map { StandardsSerializer.skill(_1) } }
      end

      def golden_paths
        authorize Standards::RegistryItem, :index?
        render json: { data: active_items.item_type_golden_path.order(:key).map { StandardsSerializer.golden_path(_1) } }
      end

      private

      def active_items
        policy_scope(Standards::RegistryItem).active.where.not(current_version_id: nil).includes(:current_version, :versions)
      end
    end
  end
end
