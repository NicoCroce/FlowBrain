class AuthController < ApplicationController
  def restore
    AuthService.new.restore_password(params[:mail])
    render json: { ok: true }
  end

  def logout
    cookies.delete(:auth_token)
    render json: { message: "bye" }
  end

  def version
    render json: { version: ENV["APP_VERSION"] }
  end

  def metric
    render json: { total: Metrics.count }
  end
end
