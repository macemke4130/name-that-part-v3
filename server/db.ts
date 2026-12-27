import type { RowDataPacket } from "mysql2";
import mysql, { type PoolConnection, type PoolOptions } from "mysql2/promise";

const common: PoolOptions = {
  connectionLimit: 10,
  // TIMESTAMP columns come back as UTC Date objects, serialized as ISO strings.
  timezone: "Z",
};

// Heroku's JawsDB add-on sets JAWSDB_URL to a full mysql:// URL. v2's .env used
// it as a plain hostname, so accept either.
const url = process.env.JAWSDB_URL;

export const pool = url?.startsWith("mysql://")
  ? mysql.createPool({ uri: url, ...common })
  : mysql.createPool({
      host: url || process.env.DB_HOST || "localhost",
      user: process.env.DB_USER,
      password: process.env.DB_PASS,
      database: process.env.DB_SCHEMA,
      ...common,
    });

// Make the session time zone match `timezone: "Z"` above.
pool.pool.on("connection", (connection) => {
  connection.query("SET time_zone = '+00:00'");
});

export async function transaction<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/** Warns at startup if db/001-v3.sql, 002-analytics.sql or 003-submissions.sql hasn't been run, instead of failing later with a 500 on every finished game. */
export async function checkSchema() {
  try {
    const [stats] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM stats WHERE Field IN ('game_id', 'answers', 'game_duration_ms', 'ip')");
    const [uuidIndex] = await pool.query<RowDataPacket[]>("SHOW INDEX FROM users WHERE Column_name = 'uuid' AND Non_unique = 0");
    if (stats.length < 4 || uuidIndex.length === 0) {
      console.error(
        "\n⚠️  The database is missing the v3 schema changes. Games can't be saved until db/001-v3.sql is run against it.\n",
      );
    }
    const [analytics] = await pool.query<RowDataPacket[]>("SHOW TABLES LIKE 'analytics'");
    if (analytics.length === 0) {
      console.error("\n⚠️  The analytics table is missing: run db/002-analytics.sql. Games still save, but nothing is counted.\n");
    }
    const [submissions] = await pool.query<RowDataPacket[]>("SHOW TABLES LIKE 'submissions'");
    if (submissions.length === 0) {
      console.error("\n⚠️  The submissions table is missing: run db/003-submissions.sql. Until then /submit can't save parts.\n");
    }
  } catch (error) {
    console.error("\n⚠️  Couldn't reach the database to check its schema:", (error as Error).message, "\n");
  }
}

export const isDuplicateKey =(error: unknown) => (error as { code?: string })?.code === "ER_DUP_ENTRY";
