"use client";

// Config dialog body for the "mqttBroker" node — broker name/port/topics
// plus a read-only display of whichever AI Service node is connected by an
// edge (auto-detected, not editable here). Split out of scada.tsx verbatim.
import React from "react";
import type { Node } from "@xyflow/react";
import { Stack, TextField, Typography, Box } from "@mui/material";

interface MqttBrokerConfigPanelProps {
  tempData: any;
  setTempData: (data: any) => void;
  textFieldStyle: any;
  configNode: Node | null;
  getConnectedServiceAiNode: (node?: Node | null) => Node | null;
}

export function MqttBrokerConfigPanel({
  tempData, setTempData, textFieldStyle, configNode, getConnectedServiceAiNode,
}: MqttBrokerConfigPanelProps) {
  const aiNode = getConnectedServiceAiNode(configNode);
  const aiIp = aiNode?.data?.ipAddress as string | undefined;

  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <TextField fullWidth size="small" label="Broker Name"
        placeholder="mqtt-main" sx={textFieldStyle}
        value={tempData.brokerName || ""}
        onChange={(e) => setTempData({ ...tempData, brokerName: e.target.value })} />
      <TextField fullWidth size="small" label="Port" disabled
        placeholder="1883" sx={textFieldStyle}
        value={tempData.port || "1883"}
        onChange={(e) => setTempData({ ...tempData, port: e.target.value })} />
      <TextField fullWidth size="small" label="Topics (comma separated)"
        placeholder="factory/#, sensor/+/data" sx={textFieldStyle}
        value={tempData.topics || ""}
        onChange={(e) => setTempData({ ...tempData, topics: e.target.value })} />
      <Box sx={{
        px: 1.5, py: 1,
        bgcolor: aiIp ? "rgba(76,175,80,0.08)" : "rgba(124,77,255,0.2)",
        borderRadius: 1,
        border: `1px solid ${aiIp ? "rgba(76,175,80,0.3)" : "rgba(124,77,255,0.2)"}`,
      }}>
        <Typography sx={{ fontSize: "11px", color: aiIp ? "#4caf50" : "#4dbeff", fontWeight: 600 }}>
          Connected AI Service IP (auto)
        </Typography>
        {aiIp ? (
          <Typography sx={{ fontSize: "13px", color: "#fff", mt: 0.5, fontWeight: 700, fontFamily: "monospace" }}>
            {aiIp}
          </Typography>
        ) : (
          <Typography sx={{ fontSize: "10px", color: "#666", mt: 0.3 }}>
            Drag an edge from mqttBroker to serviceAi node to connect.
          </Typography>
        )}
      </Box>
    </Stack>
  );
}
