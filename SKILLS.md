# ⚡ Antigravity AI — Skills & Tool Capabilities Matrix

This document catalogs all specialized skills, tool capabilities, subagent frameworks, and technical domain expertise that **Antigravity (Google DeepMind Agentic AI Assistant)** can leverage to build, architect, debug, test, and maintain the **RiderSync** platform.

---

## 📚 1. Specialized Skills & CLI Integrations

| Skill Name | Path / Source | Description & Capabilities |
| :--- | :--- | :--- |
| **`antigravity-guide`** | `~/.gemini/antigravity-cli/builtin/skills/antigravity_guide/SKILL.md` | Comprehensive sitemap and reference guide for Google Antigravity (AGY), covering `agy` CLI commands, slash commands, sidecars, custom rules, MCP tools, and subagent orchestration. |

---

## 🛠️ 2. Native AI Tool Capabilities

### 🔍 Codebase Inspection & Research
- **`grep_search`**: High-speed ripgrep search for literal patterns or regular expressions across code, configuration files, and schemas.
- **`view_file`**: Line-by-line inspection of source code, logs, binary files, and documentation.
- **`list_dir`**: Recursive directory listing and file structure inspection.

### ✏️ Code Editing & File Management
- **`replace_file_content`**: Precise single-block code edits with strict lint error tracking.
- **`multi_replace_file_content`**: Non-contiguous multi-chunk code refactoring across a single file.
- **`write_to_file`**: Safe creation of new files, documentation, artifacts, and temporary scripts.

### 💻 Terminal & Task Execution
- **`run_command`**: Direct execution of Linux bash shell commands (runs unit tests, Docker Compose, Python servers, npm builds, git operations).
- **`manage_task`**: Monitoring, status checking, stdin input sending, and cancellation of background tasks.
- **`schedule`**: One-shot timers and recurring cron timers with early-termination triggers.

### 🤖 Subagent Delegation & Multi-Agent Parallelism
- **`define_subagent`**: Dynamically defines specialized subagent roles with custom system prompts and tool permissions.
- **`invoke_subagent`**: Spawns parallel background subagents (`research`, `self`, custom roles) powered by `flash`, `pro`, or `inherit` models.
- **`send_message`**: Asynchronous inter-agent messaging between parent and subagents.
- **`manage_subagents`**: Lists or terminates running subagents.

### 🌐 Web & Image Synthesis
- **`search_web`**: Web search query execution for live documentation, APIs, and security guidelines.
- **`read_url_content`**: HTTP text extraction and HTML-to-Markdown conversion for public documentation pages.
- **`generate_image`**: Generates high-fidelity visual UI mockups, assets, and branding images.

---

## 📐 3. UML & Architectural Modeling Skills

Antigravity generates ready-to-run diagram code across multiple standards:

- **PlantUML**:
  - **Component Diagrams**: Multi-tier architecture (Client, Ingress, FastAPI, Data, External Engines).
  - **Deployment Diagrams**: Docker container topology, ports, networks, and protocols.
  - **Activity Diagrams**: Real-time group ride lifecycle, Emergency SOS & crash countdown, Gemini AI route planning.
  - **Class Diagrams & 3NF Normalized ERDs**: Information Engineering notation with PK/FK indicators.
  - **Chen's ER Notation (Peter Chen Model)**: Rectangles (Entities), Diamonds (Relationships), Ellipses (Attributes with underlined PKs).
- **Mermaid AI**:
  - **Use Case Diagrams**: Role mapping (Rider, Ride Leader, Club Admin, System Admin, Gemini AI).
  - **Sequence Diagrams**: Real-time GPS WebSocket broadcast & Emergency SOS trigger flows.
  - **Mermaid `erDiagram`**: 3NF normalized relationships with cardinality notation.
- **DBML (dbdiagram.io)**:
  - **Database Markup Language**: Enum definitions, TableGroups canvas clustering, cascading foreign key constraints (`Ref:`).

---

## 🏍️ 4. RiderSync Domain & Technical Expertise

### 🚀 Backend & Core Infrastructure
- **FastAPI & Async Python**: Modular monolith architecture, Pydantic v2 schemas, Dependency Injection pipelines (`get_db`, `get_current_user`).
- **SQLAlchemy 2.0 & AsyncPG**: Asynchronous PostgreSQL ORM models with PostGIS spatial column support.
- **JWT & Security**: Direct bcrypt hashing, OAuth2 Password Bearer authentication, secure 1-hour password reset tokens.

### 🗺️ Open Geospatial & Routing Infrastructure
- **PostGIS Spatial Queries**: `ST_DWithin` radius search, `ST_Distance` separation calculations, spatial indexing (`GEOMETRY(Point, 4326)`).
- **MapLibre GL JS Engine**: Interactive vector tile map rendering, Start/Destination markers, GeoJSON `LineString` polyline overlays, 3D perspective tilt (`setPitch`), and custom style layers (Streets, Satellite, Dark Night, Terrain, Hybrid).
- **Multi-Engine Routing**: GraphHopper motorcycle profile wrapper, OpenStreetMap OSRM road-following engine fallback, and geodesic Haversine fallback.
- **Geocoding & Autocomplete**: Photon search-as-you-type autocomplete, OpenStreetMap Nominatim global address search, and reverse geocoding.

### 📡 Real-Time Telemetry & Safety Systems
- **Apache Kafka & Zookeeper**: Event streaming bus for location updates (`LOCATION_UPDATED`) and emergency signals (`EMERGENCY_SOS`).
- **Redis In-Memory Cache**: Active rider location caching using `GEOSET` and spatial radius queries.
- **LiveKit WebRTC & MinIO S3**: Multi-channel VoIP voice streaming integration and S3 object storage for rider avatars & media.

---

## 📑 5. Available Slash Commands

Recommended slash commands available in the chat UI:
- `/goal`: Executes long-running, extra-thorough autonomous goals.
- `/schedule`: Schedules recurring instructions or one-shot timers.
- `/plan`: Requests step-by-step architectural plans before code execution.
- `/grill-me`: Interactive design decision interview.
- `/learn`: Persists custom agent behavior and project rules.
