class CreateUserCommand:
    def __init__(self, email):
        self.email = email


class CreateUserHandler:
    def handle(self, command):
        return command.email
