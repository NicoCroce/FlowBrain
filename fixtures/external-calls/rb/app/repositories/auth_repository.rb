class AuthRepository
  def restore_password(mail)
    Faraday.post("#{ENV['PORTAL_BASE_URL']}/user/reset", { email: mail })
  end
end
