class OrdersController < ApplicationController
  skip_before_action :authenticate_user!, only: [:index]
  before_action :set_order, only: [:show, :update, :destroy]
  around_action :con_audit, except: :index

  def index
  end

  def show
  end

  def create
  end
end
