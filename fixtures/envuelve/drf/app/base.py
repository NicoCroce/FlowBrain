from rest_framework.generics import GenericAPIView
from rest_framework.permissions import IsAdminUser


class BaseAdminView(GenericAPIView):
    permission_classes = [IsAdminUser]
