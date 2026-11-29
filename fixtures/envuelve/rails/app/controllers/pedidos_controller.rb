class PedidosController < ApplicationController
  skip_before_action :authenticate_user!, only: [:index]
  before_action :set_pedido, only: [:show, :update, :destroy]
  around_action :con_auditoria, except: :index

  def index
  end

  def show
  end

  def create
  end
end
