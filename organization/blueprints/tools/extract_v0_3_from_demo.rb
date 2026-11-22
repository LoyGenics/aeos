#!/usr/bin/env ruby
# frozen_string_literal: true

# Extracts the organizational structure (and ONLY the structure) from the
# AEOS Human Manager UI demo bundle (`demo_data.json`, version 0.3) into the
# canonical AEOS blueprint format (`aeos.org-blueprint/v1`).
#
# Why this exists: the canonical `ai_enterprise_org_blueprint_v0_3.json` was not
# supplied to the repository. The UI demo bundle states that its organization
# data comes from that file, so we derive the structure from it and mark the
# result `status: derived`. Every simulated metric in the demo (agent counts,
# active runs, cost, status, people, orders, events, summary) is deliberately
# discarded — none of it is operational data.
#
# Usage:
#   ruby organization/blueprints/tools/extract_v0_3_from_demo.rb \
#     /path/to/demo_data.json > organization/blueprints/aeos-org-blueprint.v0.3.0.yaml
#
# The output is deterministic for a given input file.

require "json"
require "yaml"
require "digest"

source_path = ARGV.fetch(0) { abort "usage: #{$PROGRAM_NAME} /path/to/demo_data.json" }
raw = File.read(source_path, encoding: "UTF-8")
data = JSON.parse(raw)

abort "unexpected source version #{data['version'].inspect}" unless data["version"] == "0.3"

def slug(text)
  text.downcase
      .gsub("&", " ")
      .gsub(%r{[/·]}, " ")
      .gsub(/[^a-z0-9]+/, "-")
      .gsub(/\A-+|-+\z/, "")
end

COMPANY_CEO_ROLE = "company-ceo"
GROUP_CEO_KEY = "holding.group-ceo"

def position(unit_key, title, used_keys, role: nil)
  role ||= slug(title)
  base = "#{unit_key}.#{role}"
  key = base
  n = 2
  while used_keys.include?(key)
    key = "#{base}-#{n}"
    n += 1
  end
  used_keys << key
  { "key" => key, "title" => title, "role" => role }
end

used = []
omitted = []

domains = data.fetch("groups").map do |group|
  domain_key = "holding.#{group.fetch('code').downcase}"
  head_title = group.fetch("head")
  head =
    if head_title.start_with?("Group CEO")
      { "ref" => GROUP_CEO_KEY, "source_title" => head_title }
    else
      position(domain_key, head_title, used)
    end

  offices = group.fetch("offices").map do |name, roles, mandate|
    office_key = "#{domain_key}.#{slug(name)}"
    titles = roles.split("·").map(&:strip).reject(&:empty?)
    office = { "key" => office_key, "name" => name, "mandate" => mandate }
    if titles.delete("Group CEO")
      office["head"] = { "ref" => GROUP_CEO_KEY }
      omitted << "#{name}: 'Group CEO' listed as office role -> modelled as office head reference to #{GROUP_CEO_KEY}"
    end
    office["positions"] = titles.map { |t| position(office_key, t, used) }
    office
  end

  {
    "key" => domain_key,
    "code" => group.fetch("code"),
    "name" => group.fetch("name"),
    "color" => "##{group.fetch('tone')}",
    "head" => head,
    "offices" => offices
  }
end

companies = data.fetch("companies").map do |company|
  key = slug(company.fetch("short"))
  depts = company.fetch("departments").each_with_index.map do |dept, idx|
    dept_key = "#{key}.#{slug(dept.fetch('name'))}"
    {
      "key" => dept_key,
      "number" => idx + 1,
      "name" => dept.fetch("name"),
      "mandate" => dept.fetch("description"),
      "positions" => dept.fetch("roles").map { |t| position(dept_key, t, used) }
    }
  end

  {
    "key" => key,
    "number" => company.fetch("id"),
    "name" => company.fetch("name"),
    "short_name" => company.fetch("short"),
    "localized_names" => { "vi" => company.fetch("vi") },
    "category" => company.fetch("category"),
    "color" => company.fetch("color"),
    "ceo" => position(key, company.fetch("ceo"), used, role: COMPANY_CEO_ROLE),
    "leadership" => company.fetch("leadership").map { |t| position(key, t, used) },
    "departments" => depts
  }
end

blueprint = {
  "schema" => "aeos.org-blueprint/v1",
  "key" => "aeos-holding",
  "version" => "0.3.0",
  "status" => "derived",
  "provenance" => {
    "upstream" => "ai_enterprise_org_blueprint_v0_3.json (canonical file not supplied to the repository)",
    "source" => "AEOS_Human_Manager_UI_Demos/demo_data.json (declares version 0.3; README states its organization chart comes from the upstream file)",
    "source_sha256" => Digest::SHA256.hexdigest(raw),
    "extractor" => "organization/blueprints/tools/extract_v0_3_from_demo.rb",
    "excluded_simulated_fields" => %w[
      companies[].agents companies[].activeAgents companies[].monthlyCost companies[].status
      people orders events summary
    ],
    "modelling_notes" => omitted + [
      "v0.3 does not specify functional reporting inside subsidiaries; department positions are " \
      "accountable to the company CEO until a canonical mapping is supplied.",
      "Department and office keys are derived from names; changing a name in a later blueprint " \
      "version must keep the key to preserve history."
    ]
  },
  "enterprise" => { "key" => "aeos", "name" => "AEOS Holding" },
  "holding" => {
    "key" => "holding",
    "name" => "AI Holding",
    "root_unit" => { "key" => "holding.executive-council", "name" => "Group Executive Council" },
    "head" => { "key" => GROUP_CEO_KEY, "title" => "Group CEO", "role" => "group-ceo" },
    "executive_domains" => domains
  },
  "companies" => companies
}

header = <<~TXT
  # GENERATED FILE — do not edit by hand.
  # Regenerate with organization/blueprints/tools/extract_v0_3_from_demo.rb.
  # Structure only: simulated demo metrics are excluded (see provenance).
TXT
puts header + blueprint.to_yaml(line_width: 120)
