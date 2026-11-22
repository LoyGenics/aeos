module AeosApiHelpers
  def csrf_token
    get "/api/v1/csrf"
    response.parsed_body.fetch("csrf_token")
  end

  def sign_in(email, password = AeosTestData::TEST_PASSWORD)
    post "/api/v1/session", params: { email:, password: }, headers: { "X-CSRF-Token" => csrf_token }, as: :json
    assert_response :created
    response.parsed_body
  end

  def bearer(token) = { "Authorization" => "Bearer #{token}" }

  def json = response.parsed_body
end
