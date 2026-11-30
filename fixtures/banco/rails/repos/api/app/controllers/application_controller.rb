class ApplicationController < ActionController::API
  def authenticate_user!
    head :unauthorized if request.headers['Authorization'].blank?
  end

  def current_user_id
    request.headers['X-User-Id'].to_i
  end
end
