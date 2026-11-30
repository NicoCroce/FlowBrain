from django.urls import path, re_path

from . import views

urlpatterns = [
    path("posts/", views.PostList.as_view()),
    path("posts/<int:pk>/", views.post_detail),
    re_path(r"^archive/(?P<year>[0-9]{4})/$", views.archive),
]
