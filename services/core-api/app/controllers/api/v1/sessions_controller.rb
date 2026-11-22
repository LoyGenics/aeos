module Api
  module V1
    # Browser sign-in for human principals. The session is reset on sign-in and
    # sign-out (session fixation defence); clients must use the returned
    # csrf_token (or refetch GET /api/v1/csrf) afterwards.
    class SessionsController < BaseController
      skip_before_action :authenticate!, only: :create
      skip_after_action :verify_authorized

      SIGN_IN_WINDOW = 3.minutes

      rate_limit to: 10, within: SIGN_IN_WINDOW, only: :create, with: -> {
        response.set_header("Retry-After", SIGN_IN_WINDOW.to_i.to_s)
        render_problem(:too_many_requests, "rate-limited", "Too many sign-in attempts", detail: "Try again in a few minutes.")
      }

      def show
        render json: GovernanceSerializer.session(current_principal, csrf_token: form_authenticity_token)
      end

      def create
        credentials = params.permit(:email, :password)
        if credentials[:email].blank? || credentials[:password].blank?
          return render_problem(:unprocessable_content, "invalid-parameters", "Email and password are required")
        end

        principal = Identity::Principal.authenticate_by(email: credentials[:email], password: credentials[:password])
        unless principal&.human? && principal.status_active?
          return render_problem(:unauthorized, "invalid-credentials", "Invalid email or password")
        end

        reset_session
        identity_session = Identity::Session.start!(principal:, ip_address: request.remote_ip, user_agent: request.user_agent)
        session[:identity_session_id] = identity_session.id
        principal.update_column(:last_authenticated_at, Time.current)
        Governance::AuditEvent.record!(enterprise: principal.enterprise, action: "identity.session_started",
                                       actor: Governance::Actor.for_principal(principal), subject: identity_session,
                                       subject_key: principal.email, data: { ip_address: request.remote_ip })

        render json: GovernanceSerializer.session(principal, csrf_token: form_authenticity_token), status: :created
      end

      def destroy
        if (identity_session = Current.identity_session)
          identity_session.revoke!
          Governance::AuditEvent.record!(enterprise: current_principal.enterprise, action: "identity.session_ended",
                                         actor: Governance::Actor.for_principal(current_principal), subject: identity_session,
                                         subject_key: current_principal.email)
        end
        reset_session
        head :no_content
      end
    end
  end
end
