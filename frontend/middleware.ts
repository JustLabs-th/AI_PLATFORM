import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
//////////////////////// command test sql injection ///////////////////////////////////
//curl.exe -X POST "http://localhost:6766/api/spare-part" -H "Content-Type: application/json" -d "{\"partNumber\":\"' OR '1'='1'\",\"qty\":1}"
//curl.exe -X POST "http://localhost:6766/api/spare-part" -H "Content-Type: application/json" -d "{\"description\":\"<script>alert(1)</script>\"}"
//curl.exe "http://localhost:6766/api/spare-part?search=1%20UNION%20SELECT"

const suspiciousPatterns = [
  /(\%27)|(\')|(\-\-)|(\%23)|(#)/i, // SQL Injection basic
  /(union(\s)+select)/i, // SQL Union
  /(or(\s)+1=1)/i, // Boolean-based SQL
  /<script.*?>.*?<\/script>/i, // XSS basic
];

// Paths whose body legitimately contains characters the SQL/XSS heuristic
// below would flag (Python source: "#" comments, quotes, "or"/"--" inside
// strings, etc.) — safety for these comes from the sandboxed exec + fixed
// ODBC parameter binding on the device (see mqtt/user_handler_runtime.py),
// not from this generic pattern filter, which was never meant to scan code.
const SKIP_BODY_SCAN_PATHS = [
  "/api/gateway-detection-logic",
];

const PUBLIC_PATHS = [
  "/api/login",
  "/api/register",
  // New AI Service API proxy (login + Manage Member migration) — login and
  // refresh inherently can't carry a Bearer token yet (that's what they
  // issue), and logout must work even with an already-expired token.
  "/api/backend/login",
  "/api/backend/refresh",
  "/api/backend/logout",
  "/api/health", 
  "/api/public",
  "/api/report",
  "/api/socket",
  "/api/download-dataset",
  "/api/ping",
  "/api/scada-files",
  "/api/rtsp-proxy",
  // <img src="..."> can't attach an Authorization header (same reason
  // /api/rtsp-proxy above is public) — this is the continuous-stream sibling
  // of that route, used by AddMediaDialog's "Connect RTSP" mode.
  "/api/rtsp-mjpeg-stream",
  "/api/scada-load",
  "/api/scada-health",
  "/api/marker-health",
  "/api/service-proxy",
  "/api/zip-all-cameras",
  "/api/ip-health",
  "/api/video-proxy"
];

export async function middleware(req: NextRequest) {
  const url = new URL(req.url);
  const pathname = url.pathname;

  // --- ส่วนที่เพิ่ม/แก้ไขสำหรับ CORS ---
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };

  // ดัก OPTIONS Request (Preflight)
  if (req.method === 'OPTIONS') {
    return new NextResponse(null, { status: 204, headers: corsHeaders });
  }
  // ---------------------------------

  if (pathname.startsWith("/_next") || pathname.startsWith("/api/_next")) {
    return NextResponse.next();
  }

  const isPublicPath = PUBLIC_PATHS.some((p) => pathname.startsWith(p));

  if (!isPublicPath) {
    const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      console.log(`Middleware: Blocked - No auth header for ${pathname}`);
      // ฉีด Header เข้าไปในกรณี Error ด้วย
      return NextResponse.json({ error: "Unauthorized: missing token" }, { status: 401, headers: corsHeaders });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      console.log(`Middleware: Blocked - Empty token for ${pathname}`);
      return NextResponse.json({ error: "Unauthorized: empty token" }, { status: 401, headers: corsHeaders });
    }
  }

  if (pathname !== "/api/download-dataset") {
    for (const [key, value] of url.searchParams.entries()) {
      for (const pattern of suspiciousPatterns) {
        if (pattern.test(value)) {
          console.log(`Middleware: Blocked - Suspicious query param "${key}": ${value}`);
          return NextResponse.json(
            { error: `Invalid input detected in query "${key}"` },
            { status: 400, headers: corsHeaders }
          );
        }
      }
    }
  }

  const skipBodyScan = SKIP_BODY_SCAN_PATHS.some((p) => pathname.startsWith(p));

  if (["POST", "PUT", "PATCH"].includes(req.method ?? "") && !skipBodyScan) {
    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      // สำหรับกรณีผ่านฉลุย ให้ใช้คำสั่งเพิ่ม header ด้านล่าง
    } else {
      try {
        const clone = req.clone();
        const body = await clone.json();

        if (!body || Object.keys(body).length === 0) {
          return NextResponse.json({ error: "Request body cannot be empty." }, { status: 400, headers: corsHeaders });
        }

        for (const key in body) {
          const value = body[key];
          if (typeof value === "string") {
            for (const pattern of suspiciousPatterns) {
              if (pattern.test(value)) {
                console.log(`Middleware: Blocked - Suspicious body field "${key}": ${value}`);
                return NextResponse.json(
                  { error: `Invalid input detected in body "${key}"` },
                  { status: 400, headers: corsHeaders }
                );
              }
            }
          }
        }
      } catch (err) {
        console.log(`Middleware: Could not parse body as JSON for ${pathname}, allowing through`);
      }
    }
  }

  // สำหรับกรณีที่ผ่าน Middleware ไปได้ปกติ (NextResponse.next)
  const response = NextResponse.next();
  Object.entries(corsHeaders).forEach(([key, value]) => {
    response.headers.set(key, value);
  });
  
  return response;
}

export const config = {
  matcher: ["/api/((?!_next/static|_next/image|favicon.ico).*)", "/api/:path*"],
};