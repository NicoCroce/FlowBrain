class AuthController < ApplicationController
  def restore
    AuthService.new.restore_password(params[:mail])
    render json: { ok: true }
  end

  def logout
    cookies.delete(:auth_token)
    render json: { message: "bye" }
  end
end
