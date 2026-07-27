"use client";

// Config dialog body for the "database" node — this project's DB connection
// info, verified against (and optionally pushed to) whichever AI Service
// device is connected by an edge. Split out of scada.tsx verbatim.
import React from "react";
import { Stack, TextField, Typography, Button } from "@mui/material";

interface DatabaseConfigPanelProps {
  tempData: any;
  setTempData: (data: any) => void;
  textFieldStyle: any;
  getConnectedServiceAiIp: () => string | null;
  dbConfigStatus: { loading: boolean; testing: boolean; saving: boolean; loadError: string | null };
  dbConfigMismatch: string | null;
  testDbConfigOnDevice: () => void;
  pushDbConfigToDevice: () => void;
}

export function DatabaseConfigPanel({
  tempData, setTempData, textFieldStyle, getConnectedServiceAiIp,
  dbConfigStatus, dbConfigMismatch, testDbConfigOnDevice, pushDbConfigToDevice,
}: DatabaseConfigPanelProps) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <Typography sx={{ fontSize: 11, color: "text.secondary" }}>
        This project's database config — saved on the diagram, not tied to any one device
        being online. Save (bottom-right) stores it here; Push to Device sends it to the
        connected AI Service device.
      </Typography>
      {getConnectedServiceAiIp() ? (
        dbConfigStatus.loadError ? (
          <Typography sx={{ fontSize: 11, color: "error.main" }}>
            ✗ Couldn't reach {getConnectedServiceAiIp()} to verify against this project's config:
            {" "}{dbConfigStatus.loadError}. The fields below still reflect what's saved for this
            project — Push to Device once it's back online.
          </Typography>
        ) : dbConfigMismatch ? (
          <Typography sx={{ fontSize: 11, color: "warning.main" }}>
            ⚠ {dbConfigMismatch}
          </Typography>
        ) : (
          <Typography sx={{ fontSize: 11, color: "text.secondary" }}>
            {dbConfigStatus.loading
              ? `Verifying against device ${getConnectedServiceAiIp()}…`
              : `Verified — device ${getConnectedServiceAiIp()} matches this project's config.`}
          </Typography>
        )
      ) : (
        <Typography sx={{ fontSize: 11, color: "warning.main" }}>
          Not connected to an AI Service node — connect an edge to one so Push to Device knows where to send this.
        </Typography>
      )}
      <TextField fullWidth size="small" label="DB_SERVER" placeholder="e.g. 10.88.61.33,1433" sx={textFieldStyle} value={tempData.dbServer || ""} onChange={(e) => setTempData({ ...tempData, dbServer: e.target.value })} />
      <TextField fullWidth size="small" label="DB_NAME" placeholder="e.g. FA_Machine_Learning" sx={textFieldStyle} value={tempData.dbName || ""} onChange={(e) => setTempData({ ...tempData, dbName: e.target.value })} />
      <TextField fullWidth size="small" label="DB_USER" placeholder="e.g. sa" sx={textFieldStyle} value={tempData.dbUser || ""} onChange={(e) => setTempData({ ...tempData, dbUser: e.target.value })} />
      <TextField
        fullWidth size="small" label="DB_PASSWORD" type="password" sx={textFieldStyle}
        placeholder={getConnectedServiceAiIp() ? "Leave blank to keep the saved password" : ""}
        value={tempData.dbPass || ""} onChange={(e) => setTempData({ ...tempData, dbPass: e.target.value })}
      />
      <Stack direction="row" spacing={1}>
        <Button
          size="small" variant="outlined" fullWidth
          disabled={!getConnectedServiceAiIp() || dbConfigStatus.testing}
          onClick={testDbConfigOnDevice}
        >
          {dbConfigStatus.testing ? "Testing…" : "Test Connection"}
        </Button>
        <Button
          size="small" variant="contained" fullWidth sx={{ bgcolor: "#ff9800", "&:hover": { bgcolor: "#f57c00" } }}
          disabled={!getConnectedServiceAiIp() || dbConfigStatus.saving}
          onClick={pushDbConfigToDevice}
        >
          {dbConfigStatus.saving ? "Pushing…" : "Push to Device"}
        </Button>
      </Stack>
    </Stack>
  );
}
