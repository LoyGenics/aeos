module Capabilities
  # Refuses package content that looks like a credential (the shared
  # Aeos::ExperienceInvariants secret patterns, as for lessons and episodes)
  # or like customer/private data: member names that name personal data and
  # e-mail addresses anywhere in the text (ADR-0029).
  module ContentScreen
    PRIVATE_FIELD = /\A(?:e[-_]?mail(?:_address)?|phone(?:_number)?|mobile|customer(?:_[a-z]+)?|requester_name|full_name|first_name|last_name|address|street|postal_code|zip|ssn|social_security_number|tax_id|passport(?:_number)?|date_of_birth|birth_?date|dob|credit_card(?:_number)?|card_number|iban|bank_account)\z/i
    EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/

    module_function

    # Returns [[code, message], …] with JSON pointers, never the matched value.
    def problems(document, label)
      found = Aeos::ExperienceInvariants.scan_secrets(document, label).map { [ "secret.detected", _1.message ] }
      visit(document, "", label, found)
      found
    end

    def visit(value, pointer, label, found)
      case value
      when String
        found << [ "private_data.detected", "#{label}#{pointer.presence || '/'} contains an e-mail address" ] if EMAIL.match?(value)
      when Array
        value.each_with_index { |item, index| visit(item, "#{pointer}/#{index}", label, found) }
      when Hash
        value.each do |key, member|
          found << [ "private_data.detected", "#{label}#{pointer}/#{key} names personal or customer data" ] if PRIVATE_FIELD.match?(key.to_s)
          visit(member, "#{pointer}/#{key}", label, found)
        end
      end
    end
  end
end
