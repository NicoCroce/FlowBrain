from django.http import JsonResponse
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAdminUser
from rest_framework.views import APIView
from rest_framework.viewsets import ModelViewSet

from .base import BaseAdminView


def health(request):
    return JsonResponse({})


class OrdersView(APIView):
    def get(self, request):
        return []


class CatalogViewSet(ModelViewSet):
    permission_classes = [AllowAny]

    def list(self, request):
        return []


class WebhookView(APIView):
    permission_classes = []
    authentication_classes = []

    def post(self, request):
        return []


class ReportsView(APIView):
    def get(self, request):
        return []

    permission_classes = [IsAdminUser]


@api_view(["GET"])
def profile(request):
    return []


@api_view(["POST"])
@permission_classes([AllowAny])
def registry(request):
    return []


class AuditView(BaseAdminView):
    def get(self, request):
        return []
