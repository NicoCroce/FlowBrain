require_relative "../repositories/user_repository"
require_relative "auditable"

class UserService
  include Auditable

  def initialize
    @repo = UserRepository.new
    @bus = CommandBus.new
  end

  def find(id)
    user = @repo.find(id) rescue default_user
    audit(:found)
    user
  end

  def register(email)
    begin
      user = @repo.find_by_email(email)
    rescue ActiveRecord::RecordNotFound
      user = @repo.save(email)
    end
    @bus.dispatch(CreateUserCommand.new(email))
    SendWelcomeJob.perform_later(user.id)
    user
  end

  def notify_all(notifier, user)
    notifier.notify(user)
  rescue StandardError => e
    log_failure(e)
  end

  def default_user
    nil
  end

  def log_failure(error)
    error
  end
end
