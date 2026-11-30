module Api
  module V1
    class TicketsController < ApplicationController
      before_action :authenticate_user!, except: [:index, :show]

      def index
        render json: Ticket.where(status: params.fetch(:status, 'open'))
      end

      def show
        render json: Ticket.find(params[:id])
      end

      def create
        ticket = OpenTicketService.new(current_user_id, ticket_params).call
        render json: ticket, status: :created
      end

      def update
        ticket = CloseTicketService.new(params[:id], params[:resolution]).call
        render json: ticket
      end

      def destroy
        Ticket.find(params[:id]).destroy
        head :no_content
      end

      private

      def ticket_params
        params.require(:ticket).permit(:subject, :body, :priority)
      end
    end
  end
end
