Rails.application.routes.draw do
  resources :pedidos
  get "/salud", to: "salud#show"
end
