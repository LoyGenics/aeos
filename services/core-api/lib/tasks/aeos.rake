namespace :aeos do
  def aeos_actor(name) = Governance::Actor.system(name)

  def aeos_enterprise
    Organizations::Enterprise.find_by!(key: ENV.fetch("AEOS_ENTERPRISE", "aeos"))
  end

  namespace :blueprint do
    desc "Import an organization blueprint (default: organization/blueprints/aeos-org-blueprint.v0.3.0.yaml)"
    task :import, [ :path ] => :environment do |_, args|
      path = args[:path] || Rails.configuration.x.aeos.organization_path.join("blueprints/aeos-org-blueprint.v0.3.0.yaml")
      result = Organizations::BlueprintImporter.call(path:, actor: aeos_actor("blueprint-import"))
      puts "Blueprint #{result.blueprint_import.blueprint_key}@#{result.blueprint_import.version}: #{result.blueprint_import.outcome}"
      result.stats.each { |k, v| puts format("  %-32s %d", k, v) }
    end
  end

  namespace :standards do
    desc "Import the standards & skills registry snapshot (default: governance/registry.snapshot.json)"
    task :import, [ :path ] => :environment do |_, args|
      path = args[:path] || Rails.configuration.x.aeos.organization_path.parent.join("governance/registry.snapshot.json")
      result = Standards::RegistryImporter.call(path:, enterprise: aeos_enterprise, actor: aeos_actor("standards-import"))
      puts "Registry #{result.registry_import.registry_version} #{result.registry_import.digest}: #{result.registry_import.outcome}"
      result.stats.each { |k, v| puts format("  %-32s %d", k, v) }
    end
  end

  namespace :roles do
    desc "Apply the role catalog (default: organization/roles/role-catalog.v1.yaml)"
    task :import, [ :path ] => :environment do |_, args|
      path = args[:path] || Rails.configuration.x.aeos.organization_path.join("roles/role-catalog.v1.yaml")
      result = Workforce::RoleCatalogImporter.call(path:, enterprise: aeos_enterprise, actor: aeos_actor("role-catalog-import"))
      puts "Role catalog: #{result.to_h}"
    end
  end

  namespace :workforce do
    desc "Create and assign AI employee identities for vacant positions"
    task staff: :environment do
      result = Workforce::InitialStaffing.call(enterprise: aeos_enterprise, actor: aeos_actor("initial-staffing"))
      puts "Initial staffing: #{result.to_h}"
    end
  end

  namespace :evolution do
    desc "End temporary teams, positions and assignments whose expiry has passed (ADR-0024); safe to run repeatedly"
    task expire_temporary: :environment do
      result = Evolution::ExpirySweeper.call(enterprise: aeos_enterprise, actor: aeos_actor("temporary-structure-expiry"))
      puts "Expired temporary structure: #{result.to_h}"
    end
  end

  namespace :experience do
    desc "Mark lessons stale whose review date has passed (ADR-0031); safe to run repeatedly"
    task mark_stale_lessons: :environment do
      count = Experience::LessonReviewSweeper.call(enterprise: aeos_enterprise, actor: aeos_actor("lesson-review-sweep"))
      puts "Lessons marked stale: #{count}"
    end

    desc "Record episodes whose retention date passed and retire lesson briefs relying only on them (ADR-0040); safe to run repeatedly"
    task mark_expired_episodes: :environment do
      result = Experience::RetentionSweeper.call(enterprise: aeos_enterprise, actor: aeos_actor("episode-retention-sweep"))
      puts "Episodes marked expired: #{result.episodes_marked_expired}; lesson briefs retired: #{result.lesson_briefs_retired}"
    end
  end

  namespace :principals do
    desc "Create a human enterprise admin: EMAIL=… NAME=… (password read from AEOS_ADMIN_PASSWORD or prompted)"
    task create_admin: :environment do
      email = ENV.fetch("EMAIL") { abort "EMAIL is required" }
      password = ENV["AEOS_ADMIN_PASSWORD"].presence || begin
        require "io/console"
        $stdout.print "Password (min 12 chars): "
        $stdin.noecho(&:gets).to_s.chomp.tap { puts }
      end
      principal = Identity::Bootstrap.create_admin!(enterprise: aeos_enterprise, email:, display_name: ENV.fetch("NAME", email), password:)
      puts "Created enterprise admin #{principal.email} (#{principal.id})"
    end
  end

  namespace :tokens do
    desc "Issue an API token for a principal: EMAIL=… or PRINCIPAL_ID=…, NAME=… (prints the token once)"
    task issue: :environment do
      principal = if ENV["PRINCIPAL_ID"]
        Identity::Principal.find(ENV["PRINCIPAL_ID"])
      else
        Identity::Principal.find_by!(email: ENV.fetch("EMAIL") { abort "EMAIL or PRINCIPAL_ID is required" }.downcase)
      end
      token, plaintext = Identity::ApiToken.issue!(principal:, name: ENV.fetch("NAME", "cli"))
      Governance::AuditEvent.record!(enterprise: principal.enterprise, action: "identity.api_token_issued",
                                     actor: aeos_actor("cli"), subject: token, subject_key: token.token_prefix,
                                     data: { principal_id: principal.id, name: token.name, expires_at: token.expires_at.iso8601 })
      puts "Token (shown once, store it securely): #{plaintext}"
    end

    desc "Revoke unexpired API tokens: PREFIX=aeos_… (one token) or EMAIL=…/PRINCIPAL_ID=… [NAME=…] " \
         "(that principal's tokens); REASON=… is audited [AEOS_ENTERPRISE=…]"
    task revoke: :environment do
      enterprise = aeos_enterprise
      tokens = Identity::ApiToken.active.where(enterprise:)
      if ENV["PREFIX"].present?
        tokens = tokens.where(token_prefix: ENV["PREFIX"])
      else
        principal = if ENV["PRINCIPAL_ID"].present?
          Identity::Principal.find_by!(enterprise:, id: ENV["PRINCIPAL_ID"])
        else
          Identity::Principal.find_by!(enterprise:, email: ENV.fetch("EMAIL") { abort "PREFIX, EMAIL or PRINCIPAL_ID is required" }.downcase)
        end
        tokens = tokens.where(principal:)
        tokens = tokens.where(name: ENV["NAME"]) if ENV["NAME"].present?
      end
      matched = tokens.order(:created_at).to_a
      abort "No unexpired, unrevoked token matches" if matched.empty?
      abort "PREFIX matches #{matched.size} tokens; revoke by EMAIL/PRINCIPAL_ID and NAME instead" if ENV["PREFIX"].present? && matched.size > 1

      reason = ENV["REASON"].presence || "revoked by an operator"
      ApplicationRecord.transaction do
        matched.each do |token|
          token.revoke!
          Governance::AuditEvent.record!(enterprise:, action: "identity.api_token_revoked", actor: aeos_actor("cli"),
                                         subject: token, subject_key: token.token_prefix,
                                         data: { principal_id: token.principal_id, name: token.name, reason: })
        end
      end
      matched.each { puts "Revoked #{_1.token_prefix}… (#{_1.name}, principal #{_1.principal_id})" }
    end
  end

  namespace :workflow_worker do
    desc "Create/rotate the workflow-worker service principal: COMPANIES=software[,…] CORE_API_URL=… " \
         "[ENV_FILE=path] (writes services/workflow-worker/.env.local or ENV_FILE, mode 0600; the token is never printed)"
    task provision: :environment do
      companies = ENV.fetch("COMPANIES", "software").split(",").map(&:strip).reject(&:empty?)
      # ENV_FILE lets a deployed core-api (whose image has no services/workflow-worker)
      # write the file somewhere writable, e.g. tmp/, for transfer to the worker host.
      env_file = Pathname(ENV["ENV_FILE"].presence || Rails.root.join("../workflow-worker/.env.local")).expand_path
      FileUtils.mkdir_p(env_file.dirname)
      result = nil
      # Opened before rotating: an unwritable path fails without revoking the token in use.
      File.open(env_file, File::WRONLY | File::CREAT, 0o600) do |file|
        result = Identity::ServiceProvisioner.provision!(
          enterprise: aeos_enterprise, display_name: "AEOS Workflow Worker", company_keys: companies,
          token_name: "workflow-worker", actor: aeos_actor("workflow-worker-provision")
        )
        file.truncate(0)
        file.write(<<~ENV)
          # Generated by bin/rails aeos:workflow_worker:provision — never commit or share this file.
          AEOS_CORE_API_URL=#{ENV.fetch('CORE_API_URL', 'http://127.0.0.1:3000')}
          AEOS_API_TOKEN=#{result.plaintext}
        ENV
      end
      File.chmod(0o600, env_file)
      puts "Service principal #{result.principal.display_name} (#{result.principal.id}): company_manager for #{companies.join(', ')}"
      puts "Token #{result.token.token_prefix}… written to #{env_file} (expires #{result.token.expires_at.to_date})"
    end
  end

  namespace :db do
    desc "Install append-only triggers on history tables; ROLE=… also revokes UPDATE/DELETE/TRUNCATE from that role"
    task append_only: :environment do
      tables = Governance::AppendOnlyGuard.install!
      Governance::AppendOnlyGuard.revoke!(ENV["ROLE"]) if ENV["ROLE"].present?
      puts "Append-only triggers installed on #{tables.join(', ')}#{ENV['ROLE'].present? ? "; privileges revoked from #{ENV['ROLE']}" : ''}"
    end
  end

  namespace :execution_backends do
    desc "Register or update execution-backend.v1 descriptors from a JSON file (object or array)"
    task :register, [ :path ] => :environment do |_, args|
      path = args[:path] or abort "usage: bin/rails \"aeos:execution_backends:register[path/to/descriptors.json]\""
      descriptors = Array.wrap(JSON.parse(File.read(path)))
      descriptors.each do |descriptor|
        backend = Execution::BackendRegistrar.register!(enterprise: aeos_enterprise, descriptor:, actor: aeos_actor("execution-backend-register"))
        puts format("  %-28s availability=%-11s unattended_use=%s", backend.key, backend.availability_status, backend.unattended_use)
      end
    end
  end

  # Capability packages between AEOS environments (ADR-0029). The operator acts
  # as a named person (AS=email) and is held to the same policies and gates as
  # the API: only people export or import, with manage rights on the companies.
  namespace :capabilities do
    def aeos_capability_principal(enterprise)
      email = ENV.fetch("AS") { abort "AS=<email of the person exporting or importing> is required" }
      principal = Identity::Principal.find_by(enterprise:, email: email.strip.downcase)
      abort "#{email} is not an active person of #{enterprise.key}" unless principal&.human? && principal.status_active?
      principal
    end

    desc "Export a verified or operational skill to a capability package file: SKILL_ID=… OUT=path [SCOPE=portable] AS=email [AEOS_ENTERPRISE=…]"
    task export: :environment do
      enterprise = aeos_enterprise
      principal = aeos_capability_principal(enterprise)
      skill = Capabilities::AgentSkillPolicy::Scope.new(principal, Capabilities::AgentSkill).resolve
                                                   .find_by(id: ENV.fetch("SKILL_ID") { abort "SKILL_ID is required" })
      abort "skill not found" unless skill
      abort "#{principal.email} may not export skills of this company" unless Capabilities::AgentSkillPolicy.new(principal, skill).export?
      out = ENV.fetch("OUT") { abort "OUT=<path of the package file> is required" }

      package = Capabilities::PackageBuilder.export!(skill:, principal:, scope: ENV.fetch("SCOPE", "portable"))
      File.write(out, "#{JSON.pretty_generate(package.document)}\n")
      puts "Exported #{package.skill_key} (scope #{package.scope}) as #{package.digest} to #{out}"
    rescue Capabilities::SkillManager::Error, Aeos::Contracts::ValidationError => e
      abort "Export refused: #{e.message}#{" (#{e.problems.join(', ')})" if e.respond_to?(:problems)}"
    end

    desc "Import a capability package file into one agent as a candidate skill: FILE=path AGENT=handle [COMPANY=key] [REASON=…] AS=email [AEOS_ENTERPRISE=…]"
    task import: :environment do
      enterprise = aeos_enterprise
      principal = aeos_capability_principal(enterprise)
      document = JSON.parse(File.read(ENV.fetch("FILE") { abort "FILE=<path of the package file> is required" }))
      source = Capabilities::Transfers.resolve_source!(enterprise:, document:)
      visibility = Visibility.new(principal)
      abort "package source not found" if source.same_enterprise? && !visibility.company?(source.company)

      agent = Workforce::AgentPolicy::Scope.new(principal, Workforce::Agent).resolve.find_by(handle: ENV.fetch("AGENT") { abort "AGENT=<handle> is required" })
      abort "agent not found" unless agent
      company = ENV["COMPANY"].present? ? visibility.companies.find_by(key: ENV["COMPANY"]) : agent.primary_position&.org_unit&.company
      abort "#{agent.handle} holds no position in that company" unless company && agent.current_company_ids.include?(company.id)
      transfer = Capabilities::Transfer.new(enterprise:, recipient_company: company, source_company: source.company)
      abort "#{principal.email} may not import into #{company.key}#{' from ' + source.company.key if source.company}" unless Capabilities::TransferPolicy.new(principal, transfer).create?

      package, transfers, skipped = Capabilities::Transfers.import!(source:, recipients: [ agent ], recipient_company: company, principal:, reason: ENV["REASON"])
      transfers.each do |created|
        puts "Imported #{package.skill_key} #{package.digest} into #{created.recipient_agent.handle}: transfer #{created.id} #{created.status}, " \
             "skill #{created.recipient_skill_id} candidate (compatibility: #{created.compatibility_class}; " \
             "reasons: #{created.compatibility['reasons'].map { _1['code'] }.join(', ').presence || 'none'})"
      end
      skipped.each { puts "Skipped #{_1['agent_handle']}: #{_1['reason']}#{" (#{_1['compatibility_reasons'].join(', ')})" if _1['compatibility_reasons']}" }
    rescue Capabilities::SkillManager::Error => e
      abort "Import refused: #{e.message} (#{e.problems.join(', ')})"
    end
  end

  namespace :research do
    desc "Import an AEOS-CEB bundle (manifest.json + result.json written by `pnpm --filter @aeos/research cli run`)"
    task :import, [ :bundle ] => :environment do |_, args|
      bundle = args[:bundle] or abort "usage: bin/rails \"aeos:research:import[path/to/bundle]\""
      manifest = JSON.parse(File.read(File.join(bundle, "manifest.json")))
      results = JSON.parse(File.read(File.join(bundle, "result.json")))
      actor = aeos_actor("research-import")
      enterprise = aeos_enterprise
      experiment = Research::Experiment.find_by(enterprise:, experiment_id: manifest["experiment_id"], version: manifest["version"])
      if experiment.nil?
        experiment = Research::Experiment.create!(enterprise:, manifest:)
        Governance::AuditEvent.record!(enterprise:, action: "research.experiment_created", actor:, subject: experiment, subject_key: experiment.experiment_id,
                                       data: { version: experiment.version, track: experiment.track, status: experiment.status, manifest_digest: experiment.manifest_digest })
      elsif experiment.manifest_digest != manifest.dig("seal", "digest")
        abort "#{experiment.experiment_id} v#{experiment.version} is registered with another manifest (#{experiment.manifest_digest})"
      end
      Research::ResultRecorder.call(experiment:, results:, actor:) unless experiment.results_recorded? && experiment.results.dig("seal", "digest") == results.dig("seal", "digest")
      puts "#{experiment.experiment_id} v#{experiment.version}: #{experiment.status}, #{experiment.results['evidence_class']}, analysis #{experiment.results.dig('analysis', 'status')}"
    end
  end
end
