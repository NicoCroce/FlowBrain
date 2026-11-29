export class JwtAuthGuard {
  canActivate() {
    return true;
  }
}
export class RolesGuard {
  canActivate() {
    return true;
  }
}
export class LoggingInterceptor {
  intercept() {
    return null;
  }
}
export class HttpErrorFilter {
  catch() {
    return null;
  }
}
