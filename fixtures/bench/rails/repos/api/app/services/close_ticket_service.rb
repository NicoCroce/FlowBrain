class CloseTicketService < BaseService
  def initialize(ticket_id, resolution)
    @ticket_id = ticket_id
    @resolution = resolution
  end

  def call
    ticket = Ticket.find(@ticket_id)
    ticket.update!(status: 'closed', resolution: @resolution, closed_at: Time.current)
    log_event(ticket.id, 'closed')
    send(:"notify_#{ticket.channel}", ticket)
    ticket
  end

  private

  def notify_email(ticket)
    Rails.logger.info("mail: ticket #{ticket.id} closed")
  end

  def notify_chat(ticket)
    Rails.logger.info("chat: ticket #{ticket.id} closed")
  end
end
