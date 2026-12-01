require "test_helper"

module Capabilities
  # QA3 (independent AI review of the v5 branch at fe71faf): ADR-0029 §9/§10
  # and its QA2 amendment refuse capability package content that contains an
  # e-mail address, "matched after percent-, HTML-entity- and NFKC decoding".
  # NFKC keeps Unicode format characters (Cf), so a zero-width space or word
  # joiner placed next to the "@" splits the address for ContentScreen::EMAIL
  # while it renders exactly like the address. Such a lesson is exported and
  # imported (and served to the recipient's agents after verification).
  class Qa3ContentScreenTest < ActiveSupport::TestCase
    # QA3-S3 (low)
    test "QA3-S3 an e-mail address split by an invisible format character is still refused" do
      {
        "zero-width space" => "Send the rounding report to dana.whitfield​@customer.example.com before release.",
        "word joiner" => "Send the rounding report to dana.whitfield⁠@customer.example.com before release.",
        "zero-width space in the domain" => "Send the rounding report to dana.whitfield@customer​.example.com before release."
      }.each do |label, text|
        assert_equal "dana.whitfield@customer.example.com", text[/\S+@\S+/].delete("​⁠"), "precondition (#{label})"
        codes = ContentScreen.problems({ "mechanism" => text }, "package").map(&:first)
        assert_includes codes, "private_data.detected", "an e-mail address with a #{label} passed the package content screen"
      end
    end
  end
end
