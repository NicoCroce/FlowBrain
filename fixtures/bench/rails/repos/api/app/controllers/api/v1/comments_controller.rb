module Api
  module V1
    class CommentsController < ApplicationController
      before_action :authenticate_user!, only: [:create]

      def create
        ticket = Ticket.find(params[:ticket_id])
        comment = ticket.comments.create!(body: params[:body], author_id: current_user_id)
        render json: comment, status: :created
      end
    end
  end
end
