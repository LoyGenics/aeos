require "test_helper"

module Api
  class TechnologyRadarApiTest < ActionDispatch::IntegrationTest
    T0 = Time.utc(2026, 12, 1, 9, 0, 0)

    setup do
      travel_to T0
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @worker_headers = bearer(worker.plaintext)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
    end

    teardown { travel_back }

    SOURCES = [
      { key: "npm-registry", name: "npm public registry", kind: "npm_registry", base_url: "https://registry.npmjs.org" },
      { key: "rubygems", name: "RubyGems.org API", kind: "rubygems_api", base_url: "https://rubygems.org" },
      { key: "github-releases", name: "GitHub releases API", kind: "github_releases", base_url: "https://api.github.com" }
    ].freeze

    def authorize_sources
      SOURCES.map do |source|
        post "/api/v1/technology_radar/sources", params: source.merge(company_key: "software"), headers: @manager_headers, as: :json
        assert_response :created
        json["data"]
      end
    end

    def dependency(ecosystem, name, version, manifest: "package.json", scope: "dependencies")
      { ecosystem:, name:, current_version: version, used_in: [ { manifest:, declared: version, scope: } ] }
    end

    def observation(ecosystem, name, latest, source_key:, url:, at: Time.current + 10.seconds, latest_released_at: nil,
                    latest_major_released_at: nil, current_released_at: nil, published: true, deprecated: nil)
      { ecosystem:, name:, source_key:, source_url: url, retrieved_at: at.utc.iso8601(3), http_status: 200,
        content_sha256: Digest::SHA256.hexdigest("#{name}@#{latest}"), latest_version: latest,
        latest_released_at: latest_released_at&.utc&.iso8601, latest_major_released_at: latest_major_released_at&.utc&.iso8601,
        current_released_at: current_released_at&.utc&.iso8601, current_version_published: published, deprecated: }
    end

    def npm(name, latest, **options) = observation("npm", name, latest, source_key: "npm-registry", url: "https://registry.npmjs.org/#{name.sub('/', '%2F')}", **options)

    def scan_document(dependencies:, observations:, errors: [], occurrence: nil, repository_key: "aeos", started_at: Time.current)
      { schema: "aeos.technology-radar-scan/v1", repository_key:, schedule_occurrence_id: occurrence&.fetch("id"),
        occurrence_attempt: occurrence&.fetch("attempts"), started_at: started_at.utc.iso8601(3),
        finished_at: (started_at + 40.seconds).utc.iso8601(3), dependencies:, observations:, errors: }
    end

    def record_scan(document, headers: @worker_headers, company_key: "software")
      post "/api/v1/technology_radar/scans", params: { company_key:, scan: document }, headers:, as: :json
    end

    def first_scan_document
      now = Time.current
      scan_document(
        dependencies: [
          dependency("npm", "vitest", "5.1.1", scope: "devDependencies"), dependency("npm", "typescript", "6.0.3"),
          dependency("npm", "react", "19.3.1"), dependency("npm", "left-pad", "1.3.0"),
          dependency("rubygems", "pundit", "2.5.2", manifest: "services/core-api/Gemfile.lock", scope: "DEPENDENCIES"),
          dependency("rubygems", "rails", "8.1.4.1", manifest: "services/core-api/Gemfile.lock", scope: "DEPENDENCIES"),
          dependency("github", "ruby/ruby", "3.4.13", manifest: ".ruby-version", scope: "runtime"),
          dependency("github", "nodejs/node", "26", manifest: ".node-version", scope: "runtime")
        ],
        observations: [
          npm("vitest", "5.1.2", latest_released_at: now - 4.days, latest_major_released_at: now - 60.days, current_released_at: now - 17.days),
          npm("typescript", "7.0.2", latest_released_at: now - 3.days, latest_major_released_at: now - 45.days),
          npm("react", "20.0.0", latest_released_at: now - 10.days, latest_major_released_at: now - 10.days),
          npm("left-pad", "1.3.0", latest_released_at: now - 3000.days, deprecated: "use String.prototype.padStart()"),
          observation("rubygems", "pundit", "2.5.2", source_key: "rubygems", url: "https://rubygems.org/api/v1/versions/pundit.json",
                                                     latest_released_at: Time.utc(2025, 9, 24)),
          observation("github", "ruby/ruby", "4.0.10", source_key: "github-releases", url: "https://api.github.com/repos/ruby/ruby/releases?per_page=100",
                                                       latest_released_at: now - 12.days, latest_major_released_at: Time.utc(2025, 12, 25)),
          observation("github", "nodejs/node", "26.13.1", source_key: "github-releases", url: "https://api.github.com/repos/nodejs/node/releases?per_page=100",
                                                          latest_released_at: now - 20.days, published: nil)
        ],
        errors: [ { ecosystem: "rubygems", name: "rails", source_key: "rubygems", source_url: "https://rubygems.org/api/v1/versions/rails.json",
                    retrieved_at: (now + 12.seconds).utc.iso8601(3), http_status: 503, message: "HTTP 503 Service Unavailable" } ]
      )
    end

    def entries(params = {}, headers: @viewer_headers)
      get("/api/v1/technology_radar/entries", params:, headers:)
      assert_response :ok
      json["data"].index_by { _1["package_name"] }
    end

    test "people with manage rights authorize sources on canonical HTTPS hosts and retire them" do
      body = SOURCES.first.merge(company_key: "software")
      post "/api/v1/technology_radar/sources", params: body, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/technology_radar/sources", params: body, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/technology_radar/sources", params: body, headers: @worker_headers, as: :json
      assert_response :forbidden, "the worker cannot widen what it may fetch"
      post "/api/v1/technology_radar/sources", params: body.merge(company_key: "nope"), headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      [ "https://registry.npmjs.org.evil.example", "http://registry.npmjs.org", "https://user:pw@registry.npmjs.org", "https://rubygems.org" ].each do |url|
        post "/api/v1/technology_radar/sources", params: body.merge(base_url: url), headers: @manager_headers, as: :json
        assert_response :unprocessable_content, url
        assert_match(%r{must be https://registry.npmjs.org}, json["detail"], url)
      end

      npm_source, = authorize_sources
      assert_equal [ "active", "https://registry.npmjs.org", "mgr" ], npm_source.values_at("status", "base_url", "authorized_by_display")
      post "/api/v1/technology_radar/sources", params: body, headers: @manager_headers, as: :json
      assert_response :unprocessable_content, "keys are unique per company"

      get "/api/v1/technology_radar/sources"
      assert_response :unauthorized
      get "/api/v1/technology_radar/sources", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/technology_radar/sources", params: { company: "software" }, headers: @viewer_headers
      assert_response :ok
      assert_equal %w[npm-registry rubygems github-releases], json["data"].map { _1["key"] }

      id = npm_source["id"]
      post "/api/v1/technology_radar/sources/#{id}/retire", headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/technology_radar/sources/#{id}/retire", headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/technology_radar/sources/#{SecureRandom.uuid}/retire", headers: @manager_headers, as: :json
      assert_response :not_found
      post "/api/v1/technology_radar/sources/#{id}/retire", headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal "retired", json.dig("data", "status")
      post "/api/v1/technology_radar/sources/#{id}/retire", headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert Governance::AuditEvent.exists?(enterprise: @enterprise, action: "technology_radar.source_retired")
      get "/api/v1/technology_radar/sources", headers: @viewer_headers
      assert_equal %w[rubygems github-releases npm-registry], json["data"].map { _1["key"] }, "active first, history kept"
    end

    test "a scan records entries only from fetched evidence and derives rings deterministically" do
      authorize_sources
      document = first_scan_document

      record_scan(document, headers: @anon_post_headers)
      assert_response :unauthorized
      record_scan(document, headers: @manager_headers)
      assert_response :forbidden, "people cannot record fetched evidence"
      record_scan(document, company_key: "nope")
      assert_response :unprocessable_content
      post "/api/v1/technology_radar/scans", params: { company_key: "software", scan: "no" }, headers: @worker_headers, as: :json
      assert_response :unprocessable_content

      bad = ->(&change) { document.deep_dup.tap { change.(_1) } }
      {
        bad.call { _1[:observations][0][:http_status] = 404 } => /contract|http_status/,
        bad.call { _1[:observations][0][:source_key] = "unlisted-mirror" } => /not an active authorized source/,
        bad.call { _1[:observations][0][:source_url] = "https://registry.npmjs.org.evil.example/vitest" } => /is not under/,
        bad.call { _1[:observations][4][:source_key] = "npm-registry" } => /serves npm, not rubygems/,
        bad.call { _1[:observations][0][:retrieved_at] = (T0 - 1.day).iso8601 } => /outside the scan window/,
        bad.call { _1[:dependencies].shift } => /no declared dependency/
      }.each do |doc, message|
        record_scan(doc)
        assert_response :unprocessable_content
        assert_match message, json["detail"]
      end
      assert_equal 0, TechnologyRadar::Scan.count, "rejected scans leave nothing behind"

      record_scan(document)
      assert_response :created
      scan = json["data"]
      assert_equal [ "partial", 8, 7, 1 ], scan.values_at("status", "dependencies_found", "entries_recorded", "errors_count")
      assert_equal({ "adopt" => 3, "trial" => 2, "assess" => 1, "hold" => 1 }, scan["ring_counts"])
      assert_equal [ { "ecosystem" => "rubygems", "name" => "rails", "source_key" => "rubygems", "http_status" => 503,
                       "source_url" => "https://rubygems.org/api/v1/versions/rails.json", "message" => "HTTP 503 Service Unavailable" } ],
                   scan.dig("report", "errors")
      assert_match(/## Trial\n- npm `typescript` 6.0.3 -> 7.0.2/, scan["report_markdown"])
      assert_match(/## Fetch errors \(a failed release fetch records no entry; [^)]*\)\n- rubygems `rails` \(release\): HTTP 503/, scan["report_markdown"])

      current = entries
      assert_equal %w[left-pad nodejs/node pundit react ruby/ruby typescript vitest], current.keys.sort, "no entry for the failed fetch"
      assert_equal [ "adopt", "patch" ], current["vitest"].values_at("ring", "version_gap")
      assert_equal [ "trial", "major" ], current["typescript"].values_at("ring", "version_gap")
      assert_equal [ "assess", "major" ], current["react"].values_at("ring", "version_gap")
      assert_match(/first released 2026-11-21, less than 30 days ago/, current["react"]["rationale"])
      assert_equal "hold", current["left-pad"]["ring"]
      assert_match(/deprecated: use String.prototype.padStart/, current["left-pad"]["rationale"])
      assert_equal [ "trial", "major" ], current["ruby/ruby"].values_at("ring", "version_gap")
      assert_equal [ "adopt", "none" ], current["nodejs/node"].values_at("ring", "version_gap"), "a major-only pin tracks its line"
      assert_equal [ "adopt", "none" ], current["pundit"].values_at("ring", "version_gap")
      assert_equal [ "fresh", 0, "npm-registry", "https://registry.npmjs.org/vitest" ],
                   current["vitest"].values_at("freshness", "age_days", "source_key", "source_url")
      assert_equal [ { "manifest" => "package.json", "declared" => "5.1.1", "scope" => "devDependencies" } ], current["vitest"]["used_in"]
      assert_equal [ "typescript" ], entries({ ring: "trial", repository_key: "aeos", company: "software" }).keys - [ "ruby/ruby" ]

      recorded = Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "technology_radar.scan_recorded").sole.envelope["data"]
      assert_equal [ scan["id"], "partial", 7 ], recorded.values_at("scan_id", "status", "entries_recorded")

      get "/api/v1/technology_radar/entries"
      assert_response :unauthorized
      get "/api/v1/technology_radar/entries", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/technology_radar/scans"
      assert_response :unauthorized
      get "/api/v1/technology_radar/scans", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/technology_radar/scans", params: { company: "software" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ scan["id"] ], json["data"].map { _1["id"] }
      get "/api/v1/technology_radar/scans/#{scan['id']}"
      assert_response :unauthorized
      get "/api/v1/technology_radar/scans/#{scan['id']}", headers: @nobody_headers
      assert_response :not_found
      get "/api/v1/technology_radar/scans/#{scan['id']}", headers: @viewer_headers
      assert_response :ok
      assert_equal scan["report"]["document_sha256"], json.dig("data", "report", "document_sha256")

      # Eight days later the entries are stale; a new scan supersedes them and
      # retires the dependency that left the repository.
      travel_to T0 + 8.days
      assert_equal "stale", entries["vitest"]["freshness"]
      second = first_scan_document
      second[:dependencies].reject! { _1[:name] == "typescript" }
      second[:observations].reject! { _1[:name] == "typescript" }
      second[:dependencies].find { _1[:name] == "vitest" }[:current_version] = "5.1.2"
      record_scan(second)
      assert_response :created
      assert_equal({ "superseded" => 6, "dependency_removed" => 1, "stale" => 0 }, json.dig("data", "report", "retired"))
      current = entries
      assert_equal [ "adopt", "none", "fresh" ], current["vitest"].values_at("ring", "version_gap", "freshness")
      assert_not current.key?("typescript")
      history = TechnologyRadar::Entry.where(package_name: "vitest").order(:created_at)
      assert_equal [ "superseded", history.last.id ], [ history.first.retired_reason, history.first.superseded_by_entry_id ]
      retired = entries({ include_retired: true })
      assert_equal "dependency_removed", retired["typescript"]["retired_reason"]

      # An entry whose source keeps failing is retired as stale after 30 days.
      travel_to T0 + 40.days
      third = first_scan_document
      third[:observations].reject! { _1[:name] == "pundit" }
      third[:errors] << { ecosystem: "rubygems", name: "pundit", source_key: "rubygems", source_url: "https://rubygems.org/api/v1/versions/pundit.json",
                          retrieved_at: (Time.current + 5.seconds).utc.iso8601(3), http_status: nil, message: "connect ETIMEDOUT" }
      record_scan(third)
      assert_response :created
      assert_equal 1, json.dig("data", "report", "retired", "stale")
      assert_not entries.key?("pundit")
    end

    test "a scheduled scan completes its occurrence once and replays idempotently" do
      authorize_sources
      post "/api/v1/schedules", params: { company_key: "software", name: "Weekly radar", trigger_kind: "cron", cron_expression: "0 6 * * 1",
                                          timezone: "UTC", target_kind: "technology_radar_scan", target: { repository_key: "aeos" },
                                          budget_limit_usd: "0", max_attempts: 2 }, headers: @manager_headers, as: :json
      schedule_id = json.dig("data", "id")
      post "/api/v1/schedules/#{schedule_id}/run_now", headers: @manager_headers, as: :json
      post "/api/v1/schedule_occurrences/claim", headers: @worker_headers, as: :json
      occurrence = json["data"].sole

      record_scan(first_scan_document.merge(schedule_occurrence_id: occurrence["id"], occurrence_attempt: 1, repository_key: "other-repo"))
      assert_response :unprocessable_content
      assert_match(/differs from the schedule target/, json["detail"])
      record_scan(first_scan_document.merge(schedule_occurrence_id: occurrence["id"], occurrence_attempt: 2))
      assert_response :unprocessable_content
      assert_match(/attempt 2 is stale/, json["detail"])

      document = first_scan_document.merge(schedule_occurrence_id: occurrence["id"], occurrence_attempt: 1)
      record_scan(document)
      assert_response :created
      scan_id = json.dig("data", "id")
      assert_equal occurrence["id"], json.dig("data", "schedule_occurrence_id")
      record = Scheduling::Occurrence.find(occurrence["id"])
      assert_equal [ "succeeded", scan_id ], [ record.status, record.radar_scan_id ]
      record_scan(document)
      assert_response :ok, "replaying the same occurrence returns the recorded scan"
      assert_equal scan_id, json.dig("data", "id")
      assert_equal 1, TechnologyRadar::Scan.count

      # A scan that fetched nothing is kept as history and the occurrence is retried.
      post "/api/v1/schedules/#{schedule_id}/run_now", headers: @manager_headers, as: :json
      post "/api/v1/schedule_occurrences/claim", headers: @worker_headers, as: :json
      retry_occurrence = json["data"].sole
      failed = scan_document(occurrence: retry_occurrence, dependencies: [ dependency("npm", "vitest", "5.1.2") ], observations: [],
                             errors: [ { ecosystem: "npm", name: "vitest", source_key: "npm-registry", source_url: "https://registry.npmjs.org/vitest",
                                         retrieved_at: (Time.current + 1.second).utc.iso8601(3), http_status: nil, message: "getaddrinfo ENOTFOUND" } ])
      record_scan(failed)
      assert_response :created
      assert_equal [ "failed", nil ], json["data"].values_at("status", "schedule_occurrence_id")
      retried = Scheduling::Occurrence.find(retry_occurrence["id"])
      assert_equal [ "pending", json.dig("data", "id") ], [ retried.status, retried.radar_scan_id ]
      assert_match(/fetched no observations/, retried.last_error)
      assert_equal 7, entries.size, "a failed scan retires nothing it could not observe"
    end
  end
end
