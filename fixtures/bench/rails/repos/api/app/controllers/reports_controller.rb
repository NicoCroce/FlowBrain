class ReportsController < ApplicationController
  before_action :authenticate_user!

  def show
    rows = ActiveRecord::Base.connection.execute(
      "SELECT status, COUNT(*) AS total FROM tickets WHERE created_at > NOW() - INTERVAL '30 days' GROUP BY status"
    )
    render json: rows.to_a
  end
end
