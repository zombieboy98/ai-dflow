import postgres from "postgres";

export class DeliveryDatabaseError extends Error {
  readonly code: string | undefined;

  constructor(code: string | undefined) {
    super("The workflow database could not complete the request.");
    this.code = code;
  }
}

let connection: postgres.Sql | undefined;
let taskBoardConnection: postgres.Sql | undefined;

function connectDatabase() {
  const value = process.env["DATABASE_URL"];
  if (!value) throw new DeliveryDatabaseError("DATABASE_URL_MISSING");
  const url = new URL(value);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new DeliveryDatabaseError("DATABASE_URL_INVALID");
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
  return postgres(value, options);
}

const retryableReadErrors = new Set([
  "TASKBOARD_READ_TIMEOUT",
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECTION_ENDED",
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
  "57P01",
  "57P02",
  "57P03",
]);

function databaseError(error: unknown) {
  if (error instanceof DeliveryDatabaseError) return error;
  if (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Z0-9_]{2,40}$/.test(error.code)
  ) {
    return new DeliveryDatabaseError(error.code);
  }
  return new DeliveryDatabaseError(undefined);
}

type DatabaseQuery<T> = (sql: postgres.Sql) => PromiseLike<{ value: T }[]>;

async function valueOf<T>(query: PromiseLike<{ value: T }[]>) {
  const [row] = await query;
  if (!row) throw new DeliveryDatabaseError("DATABASE_RESULT_MISSING");
  return row.value;
}

export async function queryValue<T>(query: DatabaseQuery<T>): Promise<T> {
  try {
    return await valueOf(query((connection ??= connectDatabase())));
  } catch (error) {
    throw databaseError(error);
  }
}

async function readTaskBoard<T>(query: DatabaseQuery<T>): Promise<T> {
  const client = (taskBoardConnection ??= connectDatabase());
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new DeliveryDatabaseError("TASKBOARD_READ_TIMEOUT")),
        5000,
      );
    });
    return await Promise.race([valueOf(query(client)), deadline]);
  } catch (error) {
    const failure = databaseError(error);
    if (
      failure.code &&
      retryableReadErrors.has(failure.code) &&
      taskBoardConnection === client
    ) {
      taskBoardConnection = undefined;
      void client.end({ timeout: 0 }).catch(() => undefined);
    }
    throw failure;
  } finally {
    clearTimeout(timer);
  }
}

export async function queryTaskBoardValue<T>(
  query: DatabaseQuery<T>,
): Promise<T> {
  try {
    return await readTaskBoard(query);
  } catch (error) {
    const failure = databaseError(error);
    if (!failure.code || !retryableReadErrors.has(failure.code)) throw failure;
    return await readTaskBoard(query);
  }
}
