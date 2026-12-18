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

export const isDuplicateKey = (error: unknown) => (error as { code?: string })?.code === "ER_DUP_ENTRY";
