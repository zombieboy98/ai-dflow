import postgres from "postgres";

export class DeliveryDatabaseError extends Error {
  readonly code: string | undefined;

  constructor(code: string | undefined) {
    super("The workflow database could not complete the request.");
    this.code = code;
  }
}

let connection: postgres.Sql | undefined;

function database() {
  if (connection) return connection;
  const value = process.env["DATABASE_URL"];
  if (!value) throw new DeliveryDatabaseError(undefined);
  const url = new URL(value);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new DeliveryDatabaseError(undefined);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const options = {
    max: 1,
    max_pipeline: 1,
    prepare: false,
    fetch_types: false,
    connect_timeout: 5,
    idle_timeout: 20,
    ...(!local && !url.searchParams.has("sslmode")
      ? { ssl: "require" as const }
      : {}),
  };
  connection = postgres(value, options);
  return connection;
}

export async function queryValue<T>(
  query: (sql: postgres.Sql) => PromiseLike<{ value: T }[]>,
): Promise<T> {
  try {
    const [row] = await query(database());
    if (!row) throw new DeliveryDatabaseError(undefined);
    return row.value;
  } catch (error) {
    throw new DeliveryDatabaseError(
      error instanceof postgres.PostgresError ? error.code : undefined,
    );
  }
}
