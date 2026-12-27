Rails.application.routes.draw do
  post "/auth/restore", to: "auth#restore"
  post "/auth/logout", to: "auth#logout"
end
