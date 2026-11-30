from django.http import JsonResponse
from django.views import View
from django.views.decorators.http import require_GET, require_http_methods


class PostList(View):
    def get(self, request):
        return JsonResponse({"posts": []})

    def post(self, request):
        return JsonResponse({}, status=201)


@require_http_methods(["GET", "DELETE"])
def post_detail(request, pk):
    return JsonResponse({"id": pk})


@require_GET
def archive(request, year):
    return JsonResponse({"year": year})


def health(request):
    return JsonResponse({"ok": True})
