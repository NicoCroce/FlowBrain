from django.contrib.auth.decorators import login_required
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView


@login_required
def pedidos(request):
    return []


class PagosView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        return []
