module ActionItems
  # Execution backends recorded as unavailable or unverified, with the owner's
  # unblock step (docs/PROVIDER_VERIFICATION.md). Only the owner installs,
  # signs in or supplies a key; the probe never marks a CLI available on its own.
  module BackendUnblocks
    KIND = "backend_unblock".freeze
    STATUSES = %w[unavailable unverified].freeze

    STEPS = {
      "claude-code-cli" => "Sign in with the official claude client on the worker host (check with `claude auth status`); after a " \
                           "completed supervised run, probe again with `--verified-run <engineer run id>` and re-register.",
      "codex-cli" => "Install Codex officially on the worker PATH in an environment whose reads are confined to approved content " \
                     "(ADR-0021) and sign in with the official client, then probe and re-register.",
      "gemini-cli" => "Sign in with the official gemini client in your own terminal, or set GEMINI_API_KEY in the worker's " \
                      "environment, then probe and re-register (exit 41 means the login is still not usable headless).",
      "anthropic-messages-api" => "Choose a spend limit and model, set the worker-only AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY through " \
                                  "your local secrets mechanism, probe with `--http-planning`, re-register, and create the " \
                                  "human-managed AI connection."
    }.freeze
    STEPS_BY_INTEGRATION = {
      "local_cli" => "Install and sign in to the official CLI on the worker host, then probe and re-register.",
      "provider_api" => "Configure the provider key in the worker's environment with an approved spend limit, then probe and re-register."
    }.freeze
    DEFAULT_STEP = "Resolve the recorded availability reason, then probe and re-register the descriptor."
    PROBE = "`pnpm --filter @aeos/workflow-worker cli probe-backends --out ../core-api/tmp/backends.json`, then " \
            "`bin/rails \"aeos:execution_backends:register[tmp/backends.json]\"` in services/core-api"

    module_function

    def collect(context, limit:)
      scope = context.scope(Execution::Backend).where(availability_status: STATUSES)
      backends = scope.order(:key).limit(limit).to_a
      [ context.total(scope, backends, limit), backends.map { item(context, _1) } ]
    end

    def item(context, backend)
      availability = backend.descriptor.fetch("availability", {})
      unblock = STEPS.fetch(backend.key) { STEPS_BY_INTEGRATION.fetch(backend.integration, DEFAULT_STEP) }
      evidence = [ Evidence.backend(backend), Evidence.document("docs/PROVIDER_VERIFICATION.md", "Provider verification matrix and exact unblock steps") ]
      evidence.concat(Array(availability["evidence"]).first(5).map { Evidence.external(_1) })
      Item.new(
        kind: KIND, step: "unblock_backend", subject_type: "execution_backend", subject_id: backend.id, subject_key: backend.key,
        title: backend.descriptor["display_name"].presence || backend.key, waiting_since: backend.updated_at,
        action: "#{unblock} Recorded availability: #{backend.availability_status} (#{availability['reason'].to_s.first(300)}).",
        acceptance_rule: "Only the owner installs the client, signs in or supplies a provider key; AEOS never does it for you, and a " \
                         "probe never marks a CLI available on its own. Then re-probe and re-register: #{PROBE} (enterprise " \
                         "administration). Unattended use stays #{backend.unattended_use.tr('_', ' ')} until its terms are verified.",
        evidence:,
        ineligibility_reason: ineligibility(context)
      )
    end

    def ineligibility(context)
      principal = context.principal
      return Eligibility.not_person(principal, "supply credentials or register a backend") unless principal.human?
      return if context.policy(Execution::Backend).create?

      "registering an execution backend needs enterprise administration"
    end
  end
end
