module Api
  module V1
    # Base for every v1 endpoint: authentication (session cookie or bearer
    # token), CSRF protection for cookie-authenticated requests, Pundit
    # authorization with verification, request context, and RFC 9457 errors.
    class BaseController < ActionController::API
      include ActionController::RequestForgeryProtection
      include Pundit::Authorization

      class Unauthenticated < StandardError; end

      protect_from_forgery with: :exception
      # Including RequestForgeryProtection resets this to false on the including
      # class, so the application-level setting must be re-applied here.
      self.forgery_protection_origin_check = true

      before_action :set_request_context
      before_action :authenticate!
      after_action :verify_authorized

      rescue_from Unauthenticated do
        render_problem(:unauthorized, "authentication-required", "Authentication required")
      end
      rescue_from Pundit::NotAuthorizedError do
        render_problem(:forbidden, "forbidden", "You are not permitted to perform this action")
      end
      rescue_from ActiveRecord::RecordNotFound do
        render_problem(:not_found, "not-found", "Resource not found")
      end
      rescue_from ActionController::InvalidAuthenticityToken, ActionController::InvalidCrossOriginRequest do
        render_problem(:forbidden, "csrf-token-invalid", "Missing or invalid CSRF token",
                       detail: "Fetch a token from GET /api/v1/csrf and send it in the X-CSRF-Token header.")
      end
      rescue_from ActionController::ParameterMissing do |error|
        render_problem(:unprocessable_content, "invalid-parameters", "Invalid request parameters", detail: error.message)
      end
      rescue_from JSON::ParserError do |error|
        render_problem(:unprocessable_content, "invalid-json", "Invalid JSON request body", detail: error.message)
      end
      rescue_from Aeos::Contracts::ValidationError do |error|
        render_problem(:unprocessable_content, "contract-validation-failed", "Payload failed contract validation",
                       detail: error.message, errors: { contract: error.errors })
      end
      rescue_from ActiveRecord::RecordInvalid do |error|
        render_problem(:unprocessable_content, "validation-failed", "Validation failed",
                       detail: error.message, errors: error.record.errors.messages.transform_keys(&:to_s))
      end
      rescue_from ActiveRecord::RecordNotUnique do |error|
        render_problem(:unprocessable_content, "duplicate-record", "Record already exists", detail: error.cause&.message || error.message)
      end

      private

      def set_request_context
        Current.request_id = request.request_id
        Current.correlation_id = request.headers["X-Correlation-Id"].presence&.first(200) || request.request_id
      end

      def authenticate!
        principal = bearer_token ? principal_from_bearer : principal_from_session
        raise Unauthenticated unless principal&.status_active?

        Current.principal = principal
      end

      def current_principal = Current.principal
      alias pundit_user current_principal

      def bearer_token
        return @bearer_token if defined?(@bearer_token)

        scheme, token = request.authorization.to_s.split(" ", 2)
        @bearer_token = scheme&.casecmp?("Bearer") ? token&.strip.presence : nil
      end

      def principal_from_bearer
        return @principal_from_bearer if defined?(@principal_from_bearer)

        @principal_from_bearer = Identity::ApiToken.authenticate(bearer_token)&.principal
      end

      def principal_from_session
        session_id = session[:identity_session_id]
        return nil unless session_id

        identity_session = Identity::Session.active.includes(:principal).find_by(id: session_id)
        return nil unless identity_session

        identity_session.touch_last_seen!
        Current.identity_session = identity_session
        identity_session.principal
      end

      # Requests authenticated by a *valid* bearer token carry no ambient browser
      # credentials, so CSRF does not apply. Everything else (cookie sessions,
      # anonymous sign-in, invalid bearer tokens) must pass the Rails token +
      # Origin checks.
      def verified_request?
        (bearer_token.present? && principal_from_bearer.present?) || super
      end

      def render_problem(status, slug, title, detail: nil, errors: nil)
        code = Rack::Utils.status_code(status)
        body = { type: "urn:aeos:problem:#{slug}", title:, status: code }
        body[:detail] = detail if detail
        body[:errors] = errors if errors
        render json: body, status: code, content_type: "application/problem+json"
      end

      def visibility
        @visibility ||= Visibility.new(current_principal)
      end

      def current_actor
        @current_actor ||= Governance::Actor.for_principal(current_principal)
      end

      def json_body
        return @json_body if defined?(@json_body)

        raw = request.raw_post.to_s
        parsed = raw.blank? ? {} : JSON.parse(raw)
        unless parsed.is_a?(Hash)
          raise JSON::ParserError, "request body must be a JSON object"
        end

        @json_body = parsed
      end

      def page_params(default_per_page: 50, max_per_page: 200)
        page = [ params.fetch(:page, 1).to_i, 1 ].max
        per_page = params.fetch(:per_page, default_per_page).to_i.clamp(1, max_per_page)
        [ page, per_page ]
      end
    end
  end
end
