module WorkManagement
  # Business Analyst clarification loop (ADR-0032).
  #
  # Questions are recorded only from a requirements analysis a completed run of
  # the Work Order recorded (its canonical digest is the `requirements_analysis`
  # skill-evaluation subject digest in the run's execution metadata, ADR-0030), so
  # the caller cannot choose the text. Answers come from people and are recorded
  # as the next revision of the question; nothing is edited.
  module Clarifications
    class Error < StandardError
      attr_reader :slug

      def initialize(slug, message)
        super(message)
        @slug = slug
      end
    end

    MAX_PER_ANALYSIS = 10
    MAX_OPEN = 20
    RECORDABLE_STATES = %w[draft clarifying running blocked].freeze
    REASON_CODES = %w[clarification_required].freeze
    ANALYSIS_SCHEMA = "work/requirements-analysis.v1.schema.json".freeze
    # An answer counts only with a character that is not whitespace, a separator, a
    # control or a format character; the worker uses the same class (VISIBLE_ANSWER
    # in packages/execution/src/pipeline.ts), so both sides agree on "unanswered" (QA4-RT-2).
    VISIBLE_ANSWER = /[^\p{Z}\p{Cc}\p{Cf}\s]/

    module_function

    # Current revision of every question of the Work Order, by sequence.
    def current(work_order)
      Clarification.where(enterprise_id: work_order.enterprise_id, work_order_id: work_order.id).current.order(:sequence)
    end

    def open_blocking(work_order)
      current(work_order).open.where(blocking: true)
    end

    def latest_answer_at(work_order)
      Clarification.where(enterprise_id: work_order.enterprise_id, work_order_id: work_order.id).maximum(:answered_at)
    end

    # The Work Order is blocked and its current block carries reason code clarification_required.
    def blocked_for_clarification?(work_order)
      work_order.state == "blocked" && blocked_reason_code(work_order) == "clarification_required"
    end

    def blocked_reason_code(work_order)
      return nil unless work_order.state == "blocked"

      work_order.transitions.where(to_state: "blocked").order(occurred_at: :desc, id: :desc).pick(:reason_code)
    end

    # Records the unanswered open questions of `analysis`, produced by `agent_run`.
    # Returns [current rows of the recorded questions, created count, omitted count, analysis digest].
    def record_questions!(work_order:, agent_run:, analysis:, actor:)
      raise Error.new("clarification-invalid", "requirements_analysis must be an object") unless analysis.is_a?(Hash)

      document = Aeos::Contracts.validate!(ANALYSIS_SCHEMA, analysis)
      digest = Aeos::CanonicalJson.digest(document)
      questions, omitted = questions_from(document)

      WorkOrder.transaction do
        work_order.lock!
        validate_run!(work_order, agent_run, digest)
        unless RECORDABLE_STATES.include?(work_order.state)
          raise Error.new("clarification-closed", "#{work_order.key} is #{work_order.state}; questions are recorded while it is #{RECORDABLE_STATES.join(', ')}")
        end

        existing = current(work_order).to_a
        matched = []
        to_create = []
        questions.each do |q|
          found = existing.find do |row|
            row.question == q[:question] && row.blocking == q[:blocking] &&
              (row.asked_by_agent_run_id == agent_run.id || row.answer.nil?)
          end
          found ? matched << found : to_create << q
        end

        open_count = existing.count { _1.answer.nil? }
        if open_count + to_create.size > MAX_OPEN
          raise Error.new("clarification-open-limit",
                          "#{work_order.key} already has #{open_count} open questions; at most #{MAX_OPEN} may be open. Answer some first.")
        end

        next_sequence = (Clarification.where(work_order_id: work_order.id).maximum(:sequence) || 0) + 1
        asked_at = agent_run.ended_at || Time.current
        created = to_create.each_with_index.map do |q, index|
          create_question!(work_order:, agent_run:, question: q, sequence: next_sequence + index, digest:, asked_at:, actor:)
        end

        [ (matched + created).uniq.sort_by(&:sequence), created.size, omitted, digest ]
      end
    end

    # Records `answer` by a person as the next revision of `clarification`.
    def answer!(clarification:, answer:, principal:, actor:)
      raise ArgumentError, "only a person answers clarification questions" unless principal.human?

      text = answer.is_a?(String) ? answer.strip : ""
      unless Clarification::ANSWER_LENGTH.cover?(text.length)
        raise Error.new("clarification-invalid", "answer must be #{Clarification::ANSWER_LENGTH.min} to #{Clarification::ANSWER_LENGTH.max} characters")
      end

      work_order = clarification.work_order
      WorkOrder.transaction do
        work_order.lock!
        if Clarification.exists?(enterprise_id: clarification.enterprise_id, supersedes_clarification_id: clarification.id)
          raise Error.new("clarification-superseded", "#{clarification.label} revision #{clarification.revision} was superseded; answer the current revision")
        end
        unless Clarification::ANSWERABLE_STATES.include?(work_order.state)
          raise Error.new("clarification-closed",
                          "#{work_order.key} is #{work_order.state}; answers are recorded while it is #{Clarification::ANSWERABLE_STATES.join(', ')} (reopen clarification first)")
        end

        now = Time.current
        row = Clarification.create!(
          enterprise_id: clarification.enterprise_id, work_order:, sequence: clarification.sequence,
          revision: clarification.revision + 1, supersedes: clarification, question: clarification.question,
          blocking: clarification.blocking, asked_by_agent_run_id: clarification.asked_by_agent_run_id,
          analysis_digest: clarification.analysis_digest, asked_at: clarification.asked_at,
          answer: text, answered_by: principal, answered_at: now
        )
        data = {
          clarification_id: row.id, supersedes_clarification_id: clarification.id, work_order_id: work_order.id,
          work_order_key: work_order.key, sequence: row.sequence, revision: row.revision, blocking: row.blocking,
          answered_by_principal_id: principal.id
        }
        Governance::Events.publish!(event_type: "work_order.clarification_answered", enterprise: work_order.enterprise, subject: work_order,
                                    company_id: work_order.company_id, work_order_id: work_order.id, actor:, occurred_at: now, data:)
        Governance::AuditEvent.record!(enterprise: work_order.enterprise, action: "work_order.clarification_answered", actor:,
                                       subject: work_order, subject_key: work_order.key,
                                       data: data.slice(:clarification_id, :supersedes_clarification_id, :sequence, :revision, :blocking),
                                       occurred_at: now)
        row
      end
    end

    # Unanswered open questions, deduplicated, blocking first, at most MAX_PER_ANALYSIS.
    def questions_from(document)
      unanswered = Array(document["open_questions"]).filter_map do |entry|
        next if entry["answer"].to_s.match?(VISIBLE_ANSWER)

        text = entry["question"].to_s.strip
        unless Clarification::QUESTION_LENGTH.cover?(text.length)
          raise Error.new("clarification-invalid",
                          "every question must be #{Clarification::QUESTION_LENGTH.min} to #{Clarification::QUESTION_LENGTH.max} characters (got #{text.length})")
        end
        { question: text, blocking: entry["blocking"] == true }
      end
      unique = unanswered.uniq { [ _1[:question], _1[:blocking] ] }
      ordered = unique.each_with_index.sort_by { |q, index| [ q[:blocking] ? 0 : 1, index ] }.map(&:first)
      [ ordered.first(MAX_PER_ANALYSIS), [ ordered.size - MAX_PER_ANALYSIS, 0 ].max ]
    end

    def validate_run!(work_order, agent_run, digest)
      if agent_run.enterprise_id != work_order.enterprise_id || agent_run.work_order_id != work_order.id
        raise Error.new("clarification-run-invalid", "agent_run_id must identify a run of #{work_order.key}")
      end
      unless agent_run.status == "completed"
        raise Error.new("clarification-run-invalid", "the asking run is #{agent_run.status}; only a completed run's analysis is recorded")
      end

      evaluations = Array((agent_run.execution_metadata || {})["skill_evaluations"])
      return if evaluations.any? { _1.is_a?(Hash) && _1["subject"] == "requirements_analysis" && _1["subject_digest"] == digest }

      raise Error.new("clarification-analysis-not-recorded",
                      "the run's recorded execution metadata has no requirements_analysis evaluation with digest #{digest}")
    end

    def create_question!(work_order:, agent_run:, question:, sequence:, digest:, asked_at:, actor:)
      row = Clarification.create!(
        enterprise_id: work_order.enterprise_id, work_order:, sequence:, revision: 1, question: question[:question],
        blocking: question[:blocking], asked_by_agent_run: agent_run, analysis_digest: digest, asked_at:
      )
      data = {
        clarification_id: row.id, work_order_id: work_order.id, work_order_key: work_order.key, sequence:,
        blocking: row.blocking, asked_by_agent_run_id: agent_run.id, asked_by_agent_id: agent_run.agent_id, analysis_digest: digest
      }
      Governance::Events.publish!(event_type: "work_order.clarification_requested", enterprise: work_order.enterprise, subject: work_order,
                                  company_id: work_order.company_id, work_order_id: work_order.id, actor:, data:)
      Governance::AuditEvent.record!(enterprise: work_order.enterprise, action: "work_order.clarification_requested", actor:,
                                     subject: work_order, subject_key: work_order.key,
                                     data: data.slice(:clarification_id, :sequence, :blocking, :asked_by_agent_run_id, :analysis_digest))
      row
    end

    private_class_method :questions_from, :validate_run!, :create_question!
  end
end
