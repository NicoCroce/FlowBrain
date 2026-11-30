class Comment < ApplicationRecord
  self.table_name = 'ticket_comments'

  belongs_to :ticket
end
