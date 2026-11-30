class BaseService
  def call
    raise NotImplementedError, "#{self.class.name} must implement call"
  end

  def log_event(ticket_id, kind)
    TicketEvent.create!(ticket_id: ticket_id, kind: kind)
  end
end
