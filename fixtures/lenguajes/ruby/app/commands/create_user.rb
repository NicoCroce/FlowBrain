class CreateUserCommand
  attr_reader :email

  def initialize(email)
    @email = email
  end
end

class CreateUserHandler
  def handle(command)
    command.email
  end
end

class CommandBus
  def initialize
    @handler = CreateUserHandler.new
  end

  def dispatch(command)
    @handler.handle(command)
  end
end
