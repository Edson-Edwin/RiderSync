"""Generate local qualification templates without contacting either provider."""
import argparse
import json
from pathlib import Path
import sys
import yaml

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "rs-sg-trial-"


def ref(key, owner, variable="RENDER_EXTERNAL_URL"):
    return {"key": key, "fromService": {"type": "web", "name": PREFIX + owner, "envVarKey": variable}}


def manual(key):
    return {"key": key, "sync": False}


def blueprint():
    candidate = yaml.safe_load((ROOT / "render.hybrid.production.yaml").read_text())
    services = candidate["services"]
    for service in services:
        name = service["name"].removeprefix("ridersync-")
        service["name"] = PREFIX + name
        for var in service["envVars"]:
            if var["key"] == "REALTIME_AUTHORITY_ENABLED":
                var["value"] = "true"
            if "fromService" in var:
                source = var["fromService"]
                source["name"] = PREFIX + source["name"].removeprefix("ridersync-")
        if name == "realtime":
            service["numInstances"] = 6
            # Match the isolated half-core trial. Keep the production blueprint
            # unchanged until regional mixed-load qualification.
            service["envVars"].extend([
                {"key": "WS_FANOUT_WINDOW_MS", "value": "12"},
                {"key": "GOMAXPROCS", "value": "1"},
            ])

    def add(name, folder, variables):
        services.append(dict(name=PREFIX + name, type="web", runtime="docker",
                             plan="0.5c-512mb", numInstances=2, branch="main",
                             dockerContext=folder, dockerfilePath=folder + "/Dockerfile",
                             healthCheckPath="/health", envVars=variables))

    add("media", "./services/media-service", [
        ref("JWT_SECRET", "auth", "JWT_SECRET"), ref("MEDIA_CORS_ORIGINS", "auth", "CORS_ORIGINS"),
        {"key": "MEDIA_STORAGE_MODE", "value": "supabase"},
        manual("MEDIA_SUPABASE_URL"), manual("MEDIA_SUPABASE_BUCKET"),
        manual("MEDIA_SUPABASE_SERVICE_KEY"), manual("MEDIA_PUBLIC_BASE_URL"),
    ])
    add("ai", "./services/ai-service", [])
    add("gateway", "./gateway", [
        ref("CORS_ORIGINS", "auth", "CORS_ORIGINS"), manual("GPS_URL"),
        ref("AUTH_URL", "auth"), ref("RIDE_URL", "rides"), ref("RENTAL_URL", "rentals"),
        ref("EVENT_URL", "events"), ref("REALTIME_URL", "realtime"), ref("CHAT_URL", "chat"),
        ref("MEDIA_URL", "media"), ref("AI_URL", "ai"),
    ])
    for service in services:
        service["region"] = "singapore"
        service["autoDeployTrigger"] = "off"
        service.pop("buildFilter", None)
    return candidate


def mumbai_realtime():
    """A single Fargate task. Infrastructure and service counts are managed separately."""
    spec = next(s for s in blueprint()["services"] if s["name"] == PREFIX + "realtime")
    env = [{"name": item["key"], "value": item["value"]}
           for item in spec["envVars"] if "value" in item]
    env.append({"name": "PORT", "value": "8084"})
    # Secret references are deliberately unresolved. Use a separate trial
    # account and local Rides, Valkey, and browser origins for Mumbai.
    secrets = [{"name": item["key"], "valueFrom": "<" + item["key"] + "_SSM_PARAMETER_ARN>"}
               for item in spec["envVars"] if "fromService" in item]
    return {
        "family": "rs-mumbai-trial-realtime",
        "requiresCompatibilities": ["FARGATE"],
        "networkMode": "awsvpc",
        "cpu": "512",
        "memory": "1024",
        "executionRoleArn": "<TRIAL_EXECUTION_ROLE_ARN>",
        "runtimePlatform": {"cpuArchitecture": "X86_64", "operatingSystemFamily": "LINUX"},
        "containerDefinitions": [{
            "name": "realtime", "image": "<TRIAL_IMAGE_URI_WITH_DIGEST>", "essential": True,
            "cpu": 512, "memory": 512, "readonlyRootFilesystem": True,
            "portMappings": [{"containerPort": 8084, "protocol": "tcp"}],
            "environment": env, "secrets": secrets,
            "logConfiguration": {"logDriver": "awslogs", "options": {
                "awslogs-region": "ap-south-1", "awslogs-group": "/rs-trial/realtime",
                "awslogs-stream-prefix": "realtime"}},
        }],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mumbai-realtime", action="store_true",
                        help="Generate the Mumbai realtime task template instead of Singapore YAML")
    if parser.parse_args().mumbai_realtime:
        print(json.dumps(mumbai_realtime(), indent=2))
    else:
        yaml.safe_dump(blueprint(), sys.stdout, sort_keys=False)
