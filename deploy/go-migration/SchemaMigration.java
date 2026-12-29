import org.flywaydb.core.Flyway;

/** Run the released SQL with the original Flyway version and schema history. */
public final class SchemaMigration {
    private static String required(String key) {
        var value = System.getenv(key);
        if (value == null || value.isBlank()) throw new IllegalArgumentException("Missing " + key);
        return value;
    }

    public static void main(String[] args) {
        if (args.length != 1 || !("split".equals(args[0]) || "shared".equals(args[0]))) {
            throw new IllegalArgumentException("Choose split or shared databases");
        }
        boolean shared = args[0].equals("shared");
        for (var service : new String[]{"auth", "ride", "rental"}) {
            String schema = switch (service) {
                case "auth" -> "auth_schema";
                case "ride" -> "rides_schema";
                default -> shared ? "rental_schema" : "public";
            };
            String url = shared ? required("JDBC_URL") :
                required(service.toUpperCase(java.util.Locale.ROOT) + "_JDBC_URL");
            var config = Flyway.configure()
                .dataSource(url, required("PGUSER"), required("PGPASSWORD"))
                .schemas(schema).defaultSchema(schema).locations("filesystem:/migrate/sql/" + service)
                .failOnMissingLocations(true).cleanDisabled(true).validateOnMigrate(true);
            if (shared && service.equals("rental")) {
                config.initSql("CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public; "
                        + "CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;");
            }
            config.load().migrate();
        }
    }
}
