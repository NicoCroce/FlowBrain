class AuthService
  def restore_password(mail)
    AuthRepository.new.restore_password(mail)
  end
end
