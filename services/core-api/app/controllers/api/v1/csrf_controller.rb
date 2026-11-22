module Api
  module V1
    class CsrfController < BaseController
      skip_before_action :authenticate!
      skip_after_action :verify_authorized

      def show
        render json: { csrf_token: form_authenticity_token }
      end
    end
  end
end
