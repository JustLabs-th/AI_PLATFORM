
import sql, { ConnectionPool } from "mssql";

const config: sql.config = {
  user: process.env.DB_USER!,
  password: process.env.DB_PASSWORD!,
  server: process.env.DB_SERVER!,
  database: process.env.DB_NAME!,
  options: {
    encrypt: false,
    trustServerCertificate: true,
  },
  pool: {
    max: 10,  // จำนวน connection สูงสุดใน pool
    min: 2,   // จำนวน connection ขั้นต่ำที่เก็บไว้
    idleTimeoutMillis: 30000, // ปิด connection ที่ไม่ได้ใช้งานหลัง 30 วินาที
  },
  requestTimeout: 60000,
  connectionTimeout: 30000,
};

export class Database {
  private static instance: Database;
  private POOL: ConnectionPool | null = null;
  private ALLOW: boolean = process.env.ALLOW_QUERY === "true";
  private connecting: Promise<ConnectionPool> | null = null;

  // Singleton pattern - ให้ใช้ instance เดียวกันทั้งหมด
  public static getInstance(): Database {
    if (!Database.instance) {
      Database.instance = new Database();
    }
    return Database.instance;
  }

  setAllow(value: boolean) {
    this.ALLOW = value;
  }

  private async connect(): Promise<ConnectionPool> {
    // ถ้า pool มีอยู่แล้วและเชื่อมต่ออยู่ ให้ return เลย
    if (this.POOL && this.POOL.connected) {
      return this.POOL;
    }

    // ถ้ากำลัง connect อยู่ รอให้เสร็จ
    if (this.connecting) {
      return this.connecting;
    }

    // สร้าง connection ใหม่
    this.connecting = sql.connect(config).then((pool) => {
      this.POOL = pool;
      this.connecting = null;
      console.log("Connected to SQL Server (Pool created)");

      // จัดการ error events
      pool.on('error', (err) => {
        console.error('SQL Pool Error:', err);
        this.POOL = null;
      });

      return pool;
    });

    return this.connecting;
  }

  // ใช้ตอนปิด server เท่านั้น
  async closePool() {
    if (this.POOL) {
      await this.POOL.close();
      console.log("Connection pool closed");
      this.POOL = null;
    }
  }

  async query(queryStr: string, params?: Record<string, any>) {
    const ISSELECTQUERY = /^\s*SELECT\b/i.test(queryStr);

    if (!this.ALLOW && !ISSELECTQUERY) {
      console.warn(
        "Query execution is disabled (non-SELECT query blocked)"
      );
      return [];
    }

    try {
      const POOL = await this.connect();
      const REQUEST = POOL.request();

      if (params) {
        for (const key in params) {
          REQUEST.input(key, params[key]);
        }
      }

      const result = await REQUEST.query(queryStr);
      return result.recordset || [];
    } catch (error) {
      console.error("Query error:", error);
      // ถ้า connection หลุด ลองเชื่อมใหม่
      if (this.POOL && !this.POOL.connected) {
        this.POOL = null;
      }
      throw error;
    }
    // ไม่ต้อง close pool ที่นี่!
  }
}