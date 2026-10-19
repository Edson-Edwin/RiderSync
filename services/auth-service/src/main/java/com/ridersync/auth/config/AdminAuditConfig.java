package com.ridersync.auth.config;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.service.AccountSecurityService;
import jakarta.servlet.http.*;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.*;

@Configuration
public class AdminAuditConfig implements WebMvcConfigurer {
  private final AccountSecurityService security;

  public AdminAuditConfig(AccountSecurityService security) {
    this.security = security;
  }

  @Override
  public void addInterceptors(InterceptorRegistry registry) {
    registry
        .addInterceptor(
            new HandlerInterceptor() {
              @Override
              public void afterCompletion(
                  HttpServletRequest request,
                  HttpServletResponse response,
                  Object handler,
                  Exception error) {
                if (java.util.Set.of("GET", "HEAD", "OPTIONS").contains(request.getMethod()))
                  return;
                var auth = SecurityContextHolder.getContext().getAuthentication();
                if (auth != null && auth.getPrincipal() instanceof User user)
                  security.audit(
                      user.getId(),
                      "ADMIN_" + request.getMethod(),
                      request
                          .getRequestURI()
                          .substring(0, Math.min(request.getRequestURI().length(), 128)),
                      "HTTP " + response.getStatus());
              }
            })
        .addPathPatterns("/api/v1/admin/**");
  }
}
