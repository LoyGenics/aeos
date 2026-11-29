require "json"
require "digest"

module Aeos
  # Canonical JSON for registry digests: sorted keys, no whitespace. Must stay
  # byte-identical to @aeos/standards `canonicalJson` (TypeScript); both are
  # tested against packages/contracts/test-vectors/canonical-json.json.
  # Restricted to integers and printable-ASCII keys for the same reason.
  module CanonicalJson
    module_function

    def generate(value)
      case value
      when Hash
        members = value.map do |key, member|
          key = key.to_s
          raise ArgumentError, "canonical JSON requires printable ASCII keys, got #{key.inspect}" unless key.match?(/\A[\x20-\x7e]*\z/)

          [ key, member ]
        end
        "{" + members.sort_by(&:first).map { |key, member| "#{JSON.generate(key)}:#{generate(member)}" }.join(",") + "}"
      when Array then "[" + value.map { |member| generate(member) }.join(",") + "]"
      when Integer, String, true, false, nil then JSON.generate(value)
      else raise ArgumentError, "canonical JSON cannot encode #{value.class}"
      end
    end

    def digest(value)
      "sha256:#{Digest::SHA256.hexdigest(generate(value))}"
    end
  end
end
