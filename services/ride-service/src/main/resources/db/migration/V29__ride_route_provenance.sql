-- Older distances were sometimes straight-line estimates. Preserve the figures without inventing their origin.
ALTER TABLE rides_schema.rides ADD COLUMN route_provider text
    CHECK(route_provider IN ('openrouteservice','graphhopper','unavailable'));
