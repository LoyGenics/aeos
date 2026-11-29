module TechnologyRadar
  # CVSS v3.0/v3.1 base score from a vector string (FIRST CVSS v3.1
  # specification §7.1 and Appendix A Roundup). Used only when an advisory has
  # no severity label of its own, so the derived severity is reproducible from
  # the stored vector (ADR-0028). CVSS v4 vectors are not scored.
  module Cvss3
    PREFIX = %r{\ACVSS:3\.[01]/}
    WEIGHTS = {
      "AV" => { "N" => 0.85, "A" => 0.62, "L" => 0.55, "P" => 0.2 },
      "AC" => { "L" => 0.77, "H" => 0.44 },
      "UI" => { "N" => 0.85, "R" => 0.62 },
      "CIA" => { "H" => 0.56, "L" => 0.22, "N" => 0.0 }
    }.freeze
    PRIVILEGES = { "U" => { "N" => 0.85, "L" => 0.62, "H" => 0.27 }, "C" => { "N" => 0.85, "L" => 0.68, "H" => 0.5 } }.freeze

    module_function

    # Base score (0.0..10.0) or nil when the vector is not a complete CVSS v3 base vector.
    def base_score(vector)
      metrics = parse(vector) or return nil
      scope = metrics["S"]
      iss = 1 - (1 - cia(metrics["C"])) * (1 - cia(metrics["I"])) * (1 - cia(metrics["A"]))
      impact = scope == "U" ? 6.42 * iss : (7.52 * (iss - 0.029)) - (3.25 * ((iss - 0.02)**15))
      exploitability = 8.22 * WEIGHTS["AV"][metrics["AV"]] * WEIGHTS["AC"][metrics["AC"]] * PRIVILEGES[scope][metrics["PR"]] * WEIGHTS["UI"][metrics["UI"]]
      return 0.0 if impact <= 0

      roundup(scope == "U" ? [ impact + exploitability, 10 ].min : [ 1.08 * (impact + exploitability), 10 ].min)
    end

    # Qualitative rating in the advisory vocabulary (medium is GitHub's "moderate").
    def rating(score)
      return nil if score.nil?
      return "critical" if score >= 9.0
      return "high" if score >= 7.0
      return "moderate" if score >= 4.0

      "low"
    end

    def parse(vector)
      text = vector.to_s.strip
      return nil unless text.match?(PREFIX)

      metrics = text.split("/").drop(1).to_h { |part| part.split(":", 2) }
      valid = WEIGHTS["AV"].key?(metrics["AV"]) && WEIGHTS["AC"].key?(metrics["AC"]) && WEIGHTS["UI"].key?(metrics["UI"]) &&
              PRIVILEGES.key?(metrics["S"]) && PRIVILEGES["U"].key?(metrics["PR"]) && %w[C I A].all? { WEIGHTS["CIA"].key?(metrics[_1]) }
      valid ? metrics : nil
    end

    def cia(value) = WEIGHTS["CIA"].fetch(value)

    # Appendix A: the smallest number with one decimal place >= input, robust to float error.
    def roundup(value)
      integer = (value * 100_000).round
      (integer % 10_000).zero? ? integer / 100_000.0 : ((integer / 10_000).floor + 1) / 10.0
    end

    private_class_method :parse, :cia, :roundup
  end
end
