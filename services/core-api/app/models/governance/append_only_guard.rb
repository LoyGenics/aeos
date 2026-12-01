module Governance
  # Database-level append-only enforcement for organizational history (threat
  # model T2). Rows in these tables are never updated or deleted by the
  # application; the triggers make that true for every database role, and
  # revoke! removes the privileges from a runtime role as well.
  #
  # schema.rb cannot carry triggers or grants, so install! runs idempotently from
  # bin/docker-entrypoint after db:prepare and from `bin/rails aeos:db:append_only`.
  module AppendOnlyGuard
    TABLES = %w[
      audit_events organization_change_events organization_change_applications work_order_transitions
      impact_predictions experience_episodes
      experience_lesson_versions experience_lesson_sources experience_lesson_evaluations experience_lesson_evaluation_cases
      experience_lesson_events experience_lesson_outcomes customer_request_events academy_practice_assignments
      agent_skill_events capability_evidence capability_assessments capability_assessment_cases
      agent_capability_profile_versions capability_packages work_order_clarifications company_budgets budget_alerts
    ].freeze
    FUNCTION = "aeos_forbid_history_mutation".freeze

    module_function

    def install!(connection = ActiveRecord::Base.connection)
      connection.execute(<<~SQL)
        CREATE OR REPLACE FUNCTION #{FUNCTION}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'aeos: % on % is forbidden (append-only history)', TG_OP, TG_TABLE_NAME
            USING ERRCODE = 'insufficient_privilege';
        END;
        $$;
      SQL
      TABLES.each do |table|
        quoted = connection.quote_table_name(table)
        trigger = connection.quote_column_name("#{table}_append_only")
        connection.execute("DROP TRIGGER IF EXISTS #{trigger} ON #{quoted}")
        connection.execute("CREATE TRIGGER #{trigger} BEFORE UPDATE OR DELETE ON #{quoted} FOR EACH ROW EXECUTE FUNCTION #{FUNCTION}()")
        truncate = connection.quote_column_name("#{table}_no_truncate")
        connection.execute("DROP TRIGGER IF EXISTS #{truncate} ON #{quoted}")
        connection.execute("CREATE TRIGGER #{truncate} BEFORE TRUNCATE ON #{quoted} FOR EACH STATEMENT EXECUTE FUNCTION #{FUNCTION}()")
      end
      TABLES
    end

    def installed?(connection = ActiveRecord::Base.connection)
      names = TABLES.flat_map { [ "#{_1}_append_only", "#{_1}_no_truncate" ] }
      connection.select_value(<<~SQL).to_i == names.size
        SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN (#{names.map { connection.quote(_1) }.join(', ')})
      SQL
    end

    # Removes UPDATE, DELETE and TRUNCATE on history tables from a runtime role.
    def revoke!(role, connection = ActiveRecord::Base.connection)
      raise ArgumentError, "invalid role name" unless role.to_s.match?(/\A[a-z_][a-z0-9_]{0,62}\z/)

      TABLES.each do |table|
        connection.execute("REVOKE UPDATE, DELETE, TRUNCATE ON #{connection.quote_table_name(table)} FROM #{connection.quote_column_name(role)}")
      end
    end
  end
end
