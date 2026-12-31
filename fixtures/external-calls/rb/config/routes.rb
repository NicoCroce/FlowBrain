Rails.application.routes.draw do
  post "/auth/restore", to: "auth#restore"
  post "/auth/logout", to: "auth#logout"
  get "/auth/version", to: "auth#version"
  get "/auth/metric", to: "auth#metric"
end
