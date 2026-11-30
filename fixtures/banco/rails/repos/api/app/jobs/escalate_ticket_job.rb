class EscalateTicketJob < ApplicationJob
  queue_as :escalations

  def perform(ticket_id)
    ticket = Ticket.find(ticket_id)
    return unless ticket.status == 'open'

    Comment.create!(ticket_id: ticket.id, body: 'Escalado automáticamente', internal: true)
  end
end
