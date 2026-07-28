"use client";

// Gateway raw-code-editor state + CRUD, split out of scada.tsx verbatim.
// Shared by the valve node's "Detection Logic" raw file editor AND the
// serviceAi node's "Detection Logic" tab (both browse/read/write files on
// the Gateway API — see GatewayNode/backend.py :8001 — via
// /api/gateway/folders, /api/gateway/file/read, /api/gateway/file/write).
//
// This hook only owns the generic file I/O primitives (folder list, load,
// save, dirty tracking). WHEN to load a given file (e.g. valve restoring
// gwContent from node.data on dialog open, or serviceAi resolving a
// per-project detection_logic.py path) stays in each config panel — kept
// out of here so this hook doesn't need to know about serviceAi/valve at all.
import { useCallback, useRef, useState } from "react";
import { showSnackbar } from "@/components/snackbar";

export function useGatewayFileEditor(backendUrl: string) {
  const [gwFolders, setGwFolders] = useState<Array<{
    name: string;
    detection_files: string[];
  }>>([]);
  const [gwLoading, setGwLoading] = useState(false);
  const [gwSelFolder, setGwSelFolder] = useState("");          // folder ที่เลือก
  const [gwSelFile, setGwSelFile] = useState("");              // rel_path ของไฟล์ที่เลือก
  const [gwContent, setGwContent] = useState("");              // เนื้อหาไฟล์
  const [gwFilename, setGwFilename] = useState("");            // ชื่อไฟล์ (แสดง header)
  const [gwDirty, setGwDirty] = useState(false);
  const [gwFileLoading, setGwFileLoading] = useState(false);
  const [gwSaving, setGwSaving] = useState(false);
  // serviceAi Detection Logic only (valve nodes don't touch this) — true only
  // once gwContent is KNOWN to correctly match gwSelFile (confirmed new file,
  // or successfully loaded real content). A network/other error while
  // loading leaves this false, so Save stays disabled rather than risking
  // writing unrelated leftover content over a real project's file.
  const [gwLoadOk, setGwLoadOk] = useState(false);
  const gwEditorRef = useRef<HTMLTextAreaElement>(null);
  const gwLineNumRef = useRef<HTMLDivElement>(null);

  const syncGwScroll = () => {
    if (gwEditorRef.current && gwLineNumRef.current)
      gwLineNumRef.current.scrollTop = gwEditorRef.current.scrollTop;
  };

  // โหลด folders ครั้งแรกที่ dialog valve เปิด
  const loadGwFolders = useCallback(async () => {
    setGwLoading(true);
    // ลบ setGwFolders([]), setGwSelFolder(""), setGwSelFile(""), setGwContent("") ออก
    // reset แค่ loading state
    try {
      const res = await fetch(`${backendUrl}/api/gateway/folders`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setGwFolders(data);
    } catch (e) {
      showSnackbar(`Cannot reach backend: ${e}`, "error");
    }
    setGwLoading(false);
  }, [backendUrl]);

  // โหลดไฟล์เมื่อเลือก
  const loadGwFile = useCallback(async (relPath: string) => {
    setGwFileLoading(true);
    setGwContent("");
    setGwDirty(false);
    try {
      const res = await fetch(`${backendUrl}/api/gateway/file/read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rel_path: relPath }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setGwContent(data.content);
      setGwFilename(data.filename);
    } catch (e) {
      showSnackbar(`Read failed: ${e}`, "error");
    }
    setGwFileLoading(false);
  }, [backendUrl]);

  return {
    gwFolders, setGwFolders,
    gwLoading,
    gwSelFolder, setGwSelFolder,
    gwSelFile, setGwSelFile,
    gwContent, setGwContent,
    gwFilename, setGwFilename,
    gwDirty, setGwDirty,
    gwFileLoading, setGwFileLoading,
    gwSaving, setGwSaving,
    gwLoadOk, setGwLoadOk,
    gwEditorRef, gwLineNumRef,
    syncGwScroll,
    loadGwFolders,
    loadGwFile,
  };
}
