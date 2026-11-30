class SendWelcomeJob < ApplicationJob
  queue_as :emails

  def perform(user_id)
    user = User.find(user_id)
    notifier = EmailNotifier.new
    notifier.notify(user)
  end
end
