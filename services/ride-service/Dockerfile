# Build stage
FROM maven:3.9.6-eclipse-temurin-21 AS build
WORKDIR /build
COPY pom.xml .
COPY src ./src
# Maven 3.9.6 uses Resolver's native HTTP transport.
RUN --mount=type=cache,target=/root/.m2/repository,sharing=locked \
    --mount=type=secret,id=maven_settings,target=/root/.m2/settings.xml \
    set -eu; \
    set -- -B -U -ntp -Daether.connector.http.retryHandler.count=3 \
      -Daether.connector.http.retryHandler.interval=2000 \
      -Daether.connector.http.retryHandler.intervalMax=15000 \
      -Daether.connector.requestTimeout=30000 clean package -Dmaven.test.skip=true; \
    log=$(mktemp); trap 'rm -f "$log"' EXIT; \
    if mvn "$@" > "$log" 2>&1; then \
      cat "$log"; \
    else \
      status=$?; cat "$log"; \
      if grep -Eiq 'COMPILATION ERROR|Compilation failure|Fatal error compiling' "$log" || \
         ! grep -Eiq 'Could not (find|transfer) artifact|Failed to transfer file|artifacts? could not be resolved.*[(]absent[)]|was not found in .* during a previous attempt' "$log"; then \
        exit "$status"; \
      fi; \
      echo 'Maven could not fetch a required artifact. Retrying once in 5 seconds.'; \
      sleep 5; \
      mvn "$@"; \
    fi

# Run stage
FROM eclipse-temurin:21-jre-alpine
RUN apk upgrade --no-cache
WORKDIR /app
ENV JAVA_TOOL_OPTIONS="-Xms32m -Xmx256m -XX:MaxMetaspaceSize=128m -XX:ReservedCodeCacheSize=48m -XX:MaxDirectMemorySize=32m -Xss512k -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -XX:+ExitOnOutOfMemoryError"
COPY --from=build /build/target/*.jar app.jar
EXPOSE 8082
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar app.jar"]
