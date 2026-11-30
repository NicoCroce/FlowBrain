from django.urls import include, path

from blog import views as blog_views

urlpatterns = [
    path("api/", include("blog.urls")),
    path("health/", blog_views.health),
]
