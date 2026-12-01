module Capabilities
  # Refuses package content that looks like a credential (the shared
  # Aeos::ExperienceInvariants secret patterns, as for lessons and episodes)
  # or like customer/private data: member names that name personal data, and
  # e-mail addresses in values or member names (ADR-0029 and its QA2 amendment).
  # Used on export and on import.
  #
  # Member names are split into lower-case tokens on case boundaries, digits
  # and non-alphanumerics, so "customerName", "customer_name", "customer-name"
  # and "Customer Name" are all [customer, name]. Tokens and token phrases are
  # matched whole, which keeps generic words admissible: `name` or `key` alone,
  # `username_policy`, `filename`, `addressing_mode`, `ip_address`, `http_client`.
  # E-mail addresses are matched after percent-, HTML-entity- and NFKC decoding.
  module ContentScreen
    EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/

    # Any one of these tokens names personal or customer data (a token that
    # starts with customer or patient does too).
    PRIVATE_TOKENS = %w[
      email emails phone phones telephone ssn passport iban dob birthdate birthday surname
      emailaddress phonenumber dateofbirth firstname lastname fullname creditcard cardnumber zipcode postcode postalcode
    ].to_set.freeze
    PRIVATE_PREFIXES = %w[customer patient].freeze
    # Consecutive tokens that name personal data.
    PRIVATE_PHRASES = [
      "e mail", "social security", "date of birth", "birth date", "card number", "credit card", "bank account", "account number",
      "tax id", "national id", "postal code", "zip code", "first name", "last name", "full name", "given name", "family name",
      "middle name", "maiden name", "requester name", "contact name", "street name", "mobile number", "driver license", "drivers license",
      "driving license", "driving licence"
    ].freeze
    # Member names that name personal data only on their own.
    PRIVATE_NAMES = [ %w[mobile], %w[zip], %w[street] ].freeze
    # `address` names a person's address unless a technical word qualifies it.
    TECHNICAL_ADDRESS_QUALIFIERS = %w[
      ip ipv4 ipv6 mac memory base bind listen listening server host network broadcast multicast socket virtual remote local
      loopback gateway proxy url web endpoint wallet contract hardware node peer
    ].to_set.freeze
    TECHNICAL_ADDRESS_SUFFIXES = %w[space bus width family range translation mask mode resolution].to_set.freeze
    # `client` is ordinary software vocabulary (http_client, client_id); it names a person only with these.
    CLIENT_ATTRIBUTES = %w[name names email phone address contact contacts record records details profile dob].to_set.freeze

    module_function

    # Returns [[code, message], …] with JSON pointers, never the matched value
    # (a member name that contains an e-mail address is not echoed).
    def problems(document, label)
      # Credentials are matched on the raw text and on its decoded form (NFKC, invisible
      # format characters removed, percent and HTML entities decoded), like e-mail
      # addresses, so a zero-width or full-width character cannot hide a key (QA4-CP-5).
      found = (Aeos::ExperienceInvariants.scan_secrets(document, label) + Aeos::ExperienceInvariants.scan_secrets(decoded(document), label))
              .map { [ "secret.detected", _1.message ] }.uniq
      visit(document, "", label, found)
      found
    end

    def decoded(value)
      case value
      when String then decode(value)
      when Array then value.map { decoded(_1) }
      when Hash then value.to_h { |key, member| [ decode(key.to_s), decoded(member) ] }
      else value
      end
    end

    def visit(value, pointer, label, found)
      case value
      when String
        found << [ "private_data.detected", "#{label}#{pointer.presence || '/'} contains an e-mail address" ] if email?(value)
      when Array
        value.each_with_index { |item, index| visit(item, "#{pointer}/#{index}", label, found) }
      when Hash
        value.each do |key, member|
          if email?(key)
            found << [ "private_data.detected", "#{label}#{pointer.presence || '/'} has a member name that contains an e-mail address" ]
            visit(member, "#{pointer}/(redacted member)", label, found)
            next
          end
          segment = Aeos::ExperienceInvariants.pointer_segment(key)
          found << [ "private_data.detected", "#{label}#{pointer}/#{segment} names personal or customer data" ] if private_member?(key)
          visit(member, "#{pointer}/#{segment}", label, found)
        end
      end
    end

    def email?(text) = EMAIL.match?(decode(text))

    # Percent-encoding (mailto:dana%40example.com), HTML entities (&#64;,
    # &#x40;, &commat;) and compatibility characters (full-width ＠) are
    # decoded before matching; nested encodings are decoded up to three times.
    def decode(text)
      text = normalize(text.to_s)
      3.times do
        decoded = text.gsub(/(?:%[0-9A-Fa-f]{2})+/) do |run|
          bytes = [ run.delete("%") ].pack("H*").force_encoding(Encoding::UTF_8)
          bytes.valid_encoding? ? bytes : run
        end
        decoded = decoded.gsub(/&#(?:x([0-9A-Fa-f]{1,6})|(\d{1,7}));?/) do |entity|
          code = Regexp.last_match(1) ? Regexp.last_match(1).hex : Regexp.last_match(2).to_i
          code <= 0x10FFFF && !(0xD800..0xDFFF).cover?(code) ? [ code ].pack("U") : entity
        end
        decoded = normalize(decoded.gsub(/&commat;/i, "@").gsub(/&period;/i, "."))
        break if decoded == text

        text = decoded
      end
      text
    end

    # Invisible format characters (zero-width space, word joiner, soft hyphen…) are
    # removed after NFKC so they cannot split an address past the screen (QA3-S3).
    def normalize(text) = text.valid_encoding? ? text.unicode_normalize(:nfkc).gsub(/\p{Cf}/, "") : text

    # Lower-case words of a member name, split on case boundaries and
    # non-alphanumerics; digits stay attached ("ipv4", "line1").
    def tokens(name)
      decode(name).scan(/[A-Z]{2,}\d*(?=[A-Z][a-z]|[^A-Za-z]|\z)|[A-Z]?[a-z]+\d*|[A-Z]+\d*|\d+/).map(&:downcase)
    end

    def private_member?(name)
      words = tokens(name)
      return false if words.empty?

      stems = words.map { _1.sub(/\d+\z/, "") }
      text = " #{stems.join(' ')} "
      stems.any? { |stem| PRIVATE_TOKENS.include?(stem) || stem.start_with?(*PRIVATE_PREFIXES) } ||
        PRIVATE_PHRASES.any? { text.include?(" #{_1} ") } ||
        PRIVATE_NAMES.include?(stems) ||
        personal_address?(words, stems) ||
        stems.each_cons(2).any? { |first, second| %w[client clients].include?(first) && CLIENT_ATTRIBUTES.include?(second) }
    end

    def personal_address?(words, stems)
      stems.each_with_index.any? do |stem, index|
        previous = index.positive? ? [ words[index - 1], stems[index - 1] ] : []
        %w[address addresses].include?(stem) &&
          previous.none? { TECHNICAL_ADDRESS_QUALIFIERS.include?(_1) } &&
          !TECHNICAL_ADDRESS_SUFFIXES.include?(stems[index + 1])
      end
    end
  end
end
