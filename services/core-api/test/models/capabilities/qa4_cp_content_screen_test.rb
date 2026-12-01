require "test_helper"

module Capabilities
  # QA4-CP (independent AI code review, adversarial): the QA3-S3 fix decodes
  # text (NFKC, invisible format characters removed) before the e-mail check,
  # but ContentScreen.problems runs the shared credential patterns
  # (Aeos::ExperienceInvariants.scan_secrets) on the raw text. A credential
  # written with a zero-width space or in full-width letters renders the same
  # and is recovered by the same NFKC/Cf normalization the screen already
  # applies to addresses, yet passes the package screen on export and import.
  class Qa4CpContentScreenTest < ActiveSupport::TestCase
    KEY = "sk-ant-api03-#{'Q4' * 14}".freeze

    test "QA4-CP-5 a credential split by an invisible format character or written in full-width letters is still refused" do
      {
        "zero-width space" => "Use #{KEY.sub('sk-ant', "sk-​ant")} for the sandbox.",
        "soft hyphen" => "Use #{KEY.sub('sk-ant', "sk­-ant")} for the sandbox.",
        "full-width prefix" => "Use #{KEY.sub('sk-ant', "ｓｋ-ant")} for the sandbox."
      }.each do |label, text|
        assert_includes ContentScreen.decode(text), KEY, "precondition (#{label}): the screen's own decoding recovers the credential"
        codes = ContentScreen.problems({ "mechanism" => text }, "package").map(&:first)
        assert_includes codes, "secret.detected", "a credential with a #{label} passed the package content screen"
      end
    end
  end
end
