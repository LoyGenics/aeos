# Every tenant-owned record belongs to exactly one enterprise. The database
# enforces this with composite foreign keys; this concern provides the
# association and a guard against cross-tenant associations at the Ruby level.
module EnterpriseScoped
  extend ActiveSupport::Concern

  KEY_FORMAT = /\A[a-z0-9]+(?:[.\-][a-z0-9]+)*\z/

  included do
    belongs_to :enterprise, class_name: "Organizations::Enterprise"
  end

  private

  def validate_same_enterprise(*associations)
    associations.each do |name|
      other = public_send(name)
      next if other.nil? || other.enterprise_id == enterprise_id

      errors.add(name, "must belong to the same enterprise")
    end
  end
end
