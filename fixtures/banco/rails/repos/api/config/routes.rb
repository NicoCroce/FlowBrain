Rails.application.routes.draw do
  get 'health', to: 'health#show'

  namespace :api do
    namespace :v1 do
      resources :tickets, only: [:index, :show, :create, :update, :destroy] do
        resources :comments, only: [:create]
      end
    end
  end

  scope '/internal' do
    get 'stats', to: 'reports#show'
  end
end
