class User < ApplicationRecord
  self.table_name = "users"
  has_many :posts
  validates :email, presence: true
end
