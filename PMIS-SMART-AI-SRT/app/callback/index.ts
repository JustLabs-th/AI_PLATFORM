import axios from "axios";

export const getAuthHeaders = (): Record<string, string> => {
  const token =
    typeof window !== "undefined" ? localStorage.getItem("userToken") : null;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "Cache-Control": "no-store", // ไม่ให้ cache ข้อมูลที่อาจเป็นความลับ
    Pragma: "no-cache", // เสริมความปลอดภัยในการ caching
    "X-Content-Type-Options": "nosniff", // ป้องกัน MIME sniffing attack
    "Referrer-Policy": "strict-origin-when-cross-origin", // ลดการรั่วของข้อมูล referer
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
};

export const cameraManagement = async (apiData: any) => {
  try {
    const response = await axios.post("/api/camera-config", apiData, {
      headers: getAuthHeaders(),
    });
    return response.data;
  } catch (error: any) {
    console.error("Error cameraManagement:", error);
    throw new Error(error.response?.data?.error || "Failed cameraManagement");
  }
};

export const getEmployee = async (apiData?: any) => {
  try {
    const response = await axios.post("/api/employee", apiData, {
      headers: getAuthHeaders(),
    });
    return response.data;
  } catch (error: any) {
    console.error("Error getEmployee:", error);
    throw new Error(error.response?.data?.error || "Failed getEmployee");
  }
};

export const handleConfirmConfig = async (configData: {
  nodes: any[];
  edges: any[];
  projectName: string;
  selectedIps?: string[];
}) => {
  try {
    const response = await axios.post("/api/save-config", configData, {
      headers: getAuthHeaders(),
    });
    return response.data;
  } catch (error: any) {
    console.error("Failed to apply configuration:", error);
    throw new Error(
      error.response?.data?.error || "Failed to apply configuration"
    );
  }
};

export const getScadaConfig = async (projectName?: string) => {
  const url = projectName 
    ? `/api/save-config?name=${encodeURIComponent(projectName)}`
    : `/api/save-config`;
    
  const response = await axios.get(url, { headers: getAuthHeaders() });
  return response.data;
};

export const CheckHealth = async (payload: any) => {
  try {
    const { serviceAi, gstream } = payload;
    // ตรวจสอบว่ามี gstream หรือไม่
    if (!gstream || gstream.length === 0) {
      console.log("No gstream IPs to ping");
      return { status: "ok", pings: {} };
    }
    // กรอง IP ที่ไม่ถูกต้องออก (ต้องมี 4 octets)
    const validIps = gstream.filter((ip: string) => {
      const parts = ip.split(".");
      return parts.length === 4;
    });
    if (validIps.length === 0) {
      console.error("No valid IPs found:", gstream);
      return { status: "error", pings: {} };
    }

    const gstreamQuery = encodeURIComponent(validIps.join(","));
    const url = `http://${serviceAi}:8000/health?pings=${gstreamQuery}`;
    // เพิ่ม timeout ให้นานขึ้น: 2 วินาทีต่อ 1 IP + 3 วินาที buffer
    const timeoutMs = Math.max(10000, validIps.length * 2000 + 3000);

    const response = await axios.get(url, {
      timeout: timeoutMs, // timeout แบบ dynamic
      headers: {
        "Content-Type": "application/json",
      },
    });
    return response.data;
  } catch (error: any) {
    console.error("Failed to CheckHealth:", error);
    console.error("Error details:", error.response?.data || error.message);
    return { status: "error", pings: {} };
  }
};

export const controlModules = async (endpoint: string) => {
  try {
    const response = await axios.post(`http://${endpoint}`, {});
    return response.data;
  } catch (error: any) {
    console.error("Failed to get control module:", error);
    throw new Error(
      error.response?.data?.error || "Failed to get control module"
    );
  }
};

export const getCaptureStatus = async (ipAddress: string) => {
  try {
    const response = await axios.get(`http://${ipAddress}:8000/capture/status`);
    return response.data;
  } catch (error: any) {
    console.error("Failed to get image status:", error);
    throw new Error(
      error.response?.data?.error || "Failed to get image status"
    );
  }
};


export const exportZipModule = async (formData: FormData, sessionId: string) => {
  try {
    const authHeaders = getAuthHeaders();
    const axiosInstance = axios.create({
      timeout: 0,
      transformRequest: [(data) => data], 
    });

    const response = await axiosInstance.post("/api/upload-dataset", formData, {
      headers: {
        ...authHeaders,
        'x-session-id': sessionId,
      },
    });
    
    return response.data;
  } catch (error: any) {
    console.error("Failed to export ZIP module:", error);
    
    if (error.response) {
      throw new Error(
        error.response?.data?.error || 
        `Server error: ${error.response.status}`
      );
    } else if (error.request) {
      throw new Error("No response from server. Please check your connection.");
    } else {
      throw new Error(error.message || "Failed to export dataset");
    }
  }
};
