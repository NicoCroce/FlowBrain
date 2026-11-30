class Ticket < ApplicationRecord
  has_many :comments
  has_many :ticket_events

  validates :subject, presence: true
end
