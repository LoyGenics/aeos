require "json_schemer"

module Aeos
  # Loads the language-neutral JSON Schemas from packages/contracts and
  # validates documents against them. The same schema files are used by the
  # TypeScript packages, so Ruby and TS cannot drift apart silently.
  module Contracts
    class ValidationError < StandardError
      attr_reader :schema_name, :errors

      def initialize(schema_name, errors)
        @schema_name = schema_name
        @errors = errors
        super("#{schema_name}: #{errors.first(5).join('; ')}#{' …' if errors.size > 5}")
      end
    end

    @cache = Concurrent::Map.new

    class << self
      def root
        Rails.configuration.x.aeos.contracts_path
      end

      def schema(name)
        @cache.compute_if_absent(name) do
          path = root.join("schemas", name)
          raise ArgumentError, "unknown contract schema #{name} (#{path})" unless path.file?

          JSONSchemer.schema(path)
        end
      end

      # Validates and returns the JSON-normalized document (string keys, ISO8601
      # timestamps) so callers persist exactly what was validated.
      def validate!(name, document)
        normalized = JSON.parse(JSON.generate(document))
        errors = schema(name).validate(normalized).map { |e| "#{e['data_pointer'].presence || '/'} #{e['error']}" }
        raise ValidationError.new(name, errors) if errors.any?

        normalized
      end

      def validate_event!(envelope)
        normalized = validate!("events/envelope.v1.schema.json", envelope)
        validate!("events/#{normalized['event_type']}.v#{normalized['schema_version']}.schema.json", normalized["data"])
        normalized
      end
    end
  end
end
