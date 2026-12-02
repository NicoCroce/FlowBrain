class TicketEvent < ApplicationRecord
  belongs_to :ticket

  # Quedó de una limpieza manual: nadie la llama.
  def self.purge_older_than(days)
    where('created_at < ?', days.days.ago).delete_all
  end
end
