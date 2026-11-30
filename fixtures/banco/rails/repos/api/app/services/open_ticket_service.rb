class OpenTicketService < BaseService
  def initialize(user_id, attrs)
    @user_id = user_id
    @attrs = attrs
  end

  # Alta idempotente: si el mismo usuario ya tiene abierto un ticket con ese asunto, devuelve ese.
  def call
    begin
      ticket = Ticket.create!(
        subject: @attrs[:subject],
        body: @attrs[:body],
        priority: @attrs[:priority],
        requester_id: @user_id,
        status: 'open'
      )
    rescue ActiveRecord::RecordNotUnique => e
      duplicate = find_duplicate
      raise e if duplicate.nil?

      return duplicate
    end

    log_event(ticket.id, 'opened')
    EscalateTicketJob.set(wait: 4.hours).perform_later(ticket.id) if ticket.priority == 'high'
    ticket
  end

  private

  def find_duplicate
    Ticket.where(requester_id: @user_id, subject: @attrs[:subject], status: 'open').first
  end
end
