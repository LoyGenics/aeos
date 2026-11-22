module Governance
  # Who performed an action, for audit attribution. System actors are used for
  # bootstrap tasks (blueprint import, seeds) that run without a principal.
  Actor = Data.define(:type, :principal_id, :display_name) do
    def self.for_principal(principal)
      new(type: principal.kind, principal_id: principal.id, display_name: principal.display_name)
    end

    def self.system(name)
      new(type: "system", principal_id: nil, display_name: "system:#{name}")
    end

    def to_envelope
      { "type" => type, "id" => principal_id || display_name, "display_name" => display_name }
    end
  end
end
