Rails.application.routes.draw do
  resources :users, only: [:show, :create]

  namespace :admin do
    get "/stats", to: "users#show"
  end
end
