require "test_helper"

module Capabilities
  # The package content screen (ADR-0029 and its QA2 amendment): personal or
  # customer member names in any case style, e-mail addresses in values and
  # member names, and encoded e-mail addresses. Generic words stay admissible.
  class ContentScreenTest < ActiveSupport::TestCase
    def private?(name) = ContentScreen.private_member?(name)
    def messages(document) = ContentScreen.problems(document, "package").map(&:last)

    test "member names naming personal or customer data are caught in every case style" do
      %w[customerName customer_name customer-name CustomerName CUSTOMER_NAME phoneNumber contact_email E_MAIL eMail emailAddress
         ClientEmail client_name patientId date_of_birth dateOfBirth DOB SSN IBAN passport_no credit_card_number zipCode
         address billing_address address_line1 street_name firstname first_name surname].each do |name|
        assert private?(name), "#{name} names personal data"
      end
      assert private?("Social Security Number")
      assert private?("date of birth")
      assert private?("customer％5Fname"), "full-width and percent-encoded separators are decoded"
    end

    test "generic words are not flagged" do
      %w[name key username username_policy user_name filename file_name addressing_mode ip_address ipv4_address IPAddress
         address_space http_client HTTPClient client_id mail_server mailbox zip_archive mobile_layout technologies conditions
         not_applicable_when source_enterprise_id standards_lock_digest acceptance_criteria statement].each do |name|
        refute private?(name), "#{name} is a generic word"
      end
    end

    test "e-mail addresses are caught in values and member names, also when encoded" do
      [ "Ask dana@customer.example.com", "mailto:dana.whitfield%40customer.example.com", "dana%2540customer.example.com",
        "dana&#64;customer.example.com", "dana&#x40;customer.example.com", "dana&commat;customer.example.com",
        "dana＠customer.example.com" ].each do |text|
        assert ContentScreen.email?(text), text
      end
      [ "100% of totals", "a@b", "Round each line before summing." ].each { refute ContentScreen.email?(_1), _1 }

      found = messages({ "escalate_to" => { "dana.whitfield@customer.example.com" => "primary contact" } })
      assert_equal [ "package/escalate_to has a member name that contains an e-mail address" ], found
      assert(found.none? { _1.include?("dana") }, "the matched address is never echoed")
    end

    test "problems carry JSON pointers and are empty for clean content" do
      assert_empty ContentScreen.problems({ "applicability" => { "stack" => "rails", "http_client" => "faraday" } }, "package")
      assert_equal [ "package/applicability/customerName names personal or customer data" ],
                   messages({ "applicability" => { "customerName" => "Dana" } })
    end
  end
end
