module ActionItems
  # Typed evidence references: `kind` tells a client which page shows the
  # record, `ref` identifies it (key, handle or id) and `api_path` is the
  # Core API resource that returns it, when there is one.
  module Evidence
    module_function

    def reference(kind, label, ref, api_path = nil)
      { kind:, label:, ref: ref.to_s, api_path: }
    end

    def work_order(work_order)
      reference("work_order", "Work Order #{work_order.key}", work_order.key, "/api/v1/work_orders/#{work_order.key}")
    end

    def approvals(work_order)
      reference("approval", "Approvals of #{work_order.key}", work_order.key, "/api/v1/approvals?work_order_key=#{work_order.key}")
    end

    def trace(work_order)
      reference("work_order_trace", "Trace of #{work_order.key}", work_order.key, "/api/v1/operations/work_orders/#{work_order.key}/trace")
    end

    def agent_runs(work_order)
      reference("agent_runs", "Agent runs of #{work_order.key}", work_order.key, "/api/v1/agent_runs?work_order_key=#{work_order.key}")
    end

    def episode(id, label)
      reference("episode", label, id)
    end

    def lesson(lesson)
      reference("lesson", "Lesson #{lesson.key} v#{lesson.version}", lesson.id, "/api/v1/experience/lessons/#{lesson.id}")
    end

    def lesson_evaluation(lesson, evaluation)
      result = evaluation.passed ? "passed" : "did not pass"
      label = "Held-out evaluation of v#{evaluation.lesson_version}: #{evaluation.passed_case_count}/#{evaluation.case_count} cases passed, " \
              "#{evaluation.regression_count} regression(s); #{result}"
      reference("lesson_evaluation", label, evaluation.id, "/api/v1/experience/lessons/#{lesson.id}")
    end

    def agent(agent)
      reference("agent", "Agent #{agent.display_name}", agent.handle, "/api/v1/agents/#{agent.handle}")
    end

    def skill(skill, label = "Skill #{skill.skill_key} (#{skill.status})")
      reference("agent_skill", label, skill.id, "/api/v1/agents/#{skill.agent.handle}/skills/#{skill.id}")
    end

    def transfer(transfer)
      reference("capability_transfer", "Transfer (#{transfer.status.tr('_', ' ')})", transfer.id, "/api/v1/capability_transfers/#{transfer.id}")
    end

    def package(package)
      reference("capability_package", "Package #{package.skill_key} (#{package.scope})", package.id, "/api/v1/capability_packages/#{package.id}")
    end

    def brief(brief)
      reference("academy_brief", "Academy brief: #{brief.title}", brief.id, "/api/v1/academy/briefs/#{brief.id}")
    end

    def backend(backend)
      reference("execution_backend", "Execution backend #{backend.key}", backend.key, "/api/v1/execution_backends")
    end

    def document(path, label)
      reference("document", label, path)
    end

    # Text recorded by an operator (a URL or a reproducible command); shown as data.
    def external(text)
      value = text.to_s.first(300)
      reference("external_reference", value, value)
    end
  end
end
