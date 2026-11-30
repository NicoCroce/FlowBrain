class UsersController < ApplicationController
  before_action :authenticate_user!, only: [:create]

  def show
    service = UserService.new
    render json: service.find(params[:id])
  end

  def create
    service = UserService.new
    user = service.register(params[:email])
    render json: user, status: :created
  end
end
