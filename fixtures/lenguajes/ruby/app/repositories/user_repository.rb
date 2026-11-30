require_relative "../models/user"

class UserRepository
  def find(id)
    User.find(id)
  end

  def find_by_email(email)
    User.find_by(email: email)
  end

  def save(email)
    User.create!(email: email)
  end
end
