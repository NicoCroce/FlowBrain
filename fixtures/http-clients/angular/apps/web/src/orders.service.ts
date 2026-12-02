import { Injectable, inject } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { environment } from "./environment";

export interface NewOrder {
  productId: string;
  count: number;
}

export interface Order {
  id: string;
  status: string;
  total: number;
}

export interface Filter {
  page: number;
}

@Injectable({ providedIn: "root" })
export class OrdersService {
  private readonly base = environment.apiUrl;
  constructor(private http: HttpClient) {}

  list(f: Filter) {
    return this.http.get<Order[]>(`${this.base}/orders`, { params: f });
  }
  ver(id: string) {
    return this.http.get<Order>(`${this.base}/orders/${id}`);
  }
  create(p: NewOrder) {
    return this.http.post<Order>(`${this.base}/orders`, p);
  }
  delete(id: string) {
    return this.http.delete(`${this.base}/orders/${id}`);
  }
  cancel(id: string) {
    return this.http.request("PUT", `${this.base}/orders/${id}`, { body: { status: "canceled" } });
  }
}

@Injectable({ providedIn: "root" })
export class HealthService {
  private http = inject(HttpClient);
  private map = new Map<string, string>();

  health() {
    return this.http.get("/api/health");
  }
  built(target: () => string) {
    return this.http.get(target());
  }
  noEsHttp() {
    return this.map.get("x");
  }
}
