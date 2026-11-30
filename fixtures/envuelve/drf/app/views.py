from django.http import JsonResponse
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAdminUser
from rest_framework.views import APIView
from rest_framework.viewsets import ModelViewSet

from .base import BaseAdminView


def salud(request):
    return JsonResponse({})


class PedidosView(APIView):
    def get(self, request):
        return []


class CatalogoViewSet(ModelViewSet):
    permission_classes = [AllowAny]

    def list(self, request):
        return []


class WebhookView(APIView):
    permission_classes = []
    authentication_classes = []

    def post(self, request):
        return []


class ReportesView(APIView):
    def get(self, request):
        return []

    permission_classes = [IsAdminUser]


@api_view(["GET"])
def perfil(request):
    return []


@api_view(["POST"])
@permission_classes([AllowAny])
def registro(request):
    return []


class AuditoriaView(BaseAdminView):
    def get(self, request):
        return []
