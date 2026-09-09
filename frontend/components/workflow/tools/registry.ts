import { ToolDefinition, ToolValidationResult } from './types';
import { CameraToolProperties } from './CameraToolProperties';
import { HttpToolProperties } from './HttpToolProperties';
import { MqttToolProperties } from './MqttToolProperties';
import { DatabaseToolProperties } from './DatabaseToolProperties';
import { StorageToolProperties } from './StorageToolProperties';
import { ModelToolProperties } from './ModelToolProperties';
import { PrimitiveToolsProperties } from './PrimitiveToolsProperties';
import { GenericToolProperties } from './GenericToolProperties';
import { EventToolProperties } from './EventToolProperties';
import { PlcToolProperties } from './PlcToolProperties';
import { hasPlaintextRtspCredentials } from './cameraSecurity';

const toolDefinitions: Record<string, ToolDefinition> = {
  camera: {
    type: 'camera',
    name: 'Camera',
    category: 'Input',
    icon: 'camera',
    defaultConfig: (toolKey: string) => ({
      connection_mode: 'edge_camera',
      binding_key: toolKey,
      transport: 'tcp',
      reconnect_delay_sec: 3,
    }),
    normalizeConfig: (config: Record<string, any>, toolKey: string) => {
      const mode = config.connection_mode || 'edge_camera';
      const norm: Record<string, any> = { ...config, connection_mode: mode, binding_key: toolKey };
      if (mode === 'edge_camera') {
        delete norm.rtsp_url;
      } else {
        delete norm.edge_id;
        delete norm.camera_key;
      }
      return norm;
    },
    validate: (config: Record<string, any>): ToolValidationResult => {
      const errors: Record<string, string> = {};
      const mode = config.connection_mode || 'edge_camera';
      if (mode === 'direct_rtsp') {
        if (!String(config.rtsp_url || '').trim()) {
          errors.rtsp_url = 'RTSP URL is required for Direct RTSP mode';
        } else if (hasPlaintextRtspCredentials(config.rtsp_url)) {
          errors.rtsp_url = 'Embedded RTSP credentials must use ${SECRET_KEY} bindings; plaintext credentials cannot be saved.';
        }
      } else {
        if (!String(config.edge_id || '').trim()) {
          errors.edge_id = 'Select an Edge device';
        }
        if (!String(config.camera_key || '').trim()) {
          errors.camera_key = 'Select a camera';
        }
      }
      return { valid: Object.keys(errors).length === 0, errors };
    },
    PropertyEditor: CameraToolProperties,
    secretFields: [
      { key: 'rtsp_url', label: 'RTSP URL Credentials', description: 'Stream credentials' },
    ],
  },
  http: {
    type: 'http',
    name: 'HTTP',
    category: 'Network',
    icon: 'globe',
    defaultConfig: () => ({
      base_url: '',
      timeout_seconds: 30,
    }),
    normalizeConfig: (config: Record<string, any>) => ({ ...config }),
    validate: (config: Record<string, any>): ToolValidationResult => {
      const errors: Record<string, string> = {};
      if (!String(config.base_url || '').trim()) {
        errors.base_url = 'Base URL is required';
      }
      return { valid: Object.keys(errors).length === 0, errors };
    },
    PropertyEditor: HttpToolProperties,
    secretFields: [
      { key: 'auth_header', label: 'Authorization Header', description: 'API token' },
    ],
  },
  mqtt: {
    type: 'mqtt',
    name: 'MQTT',
    category: 'Network',
    icon: 'radio',
    defaultConfig: () => ({
      broker_url: '',
      port: 1883,
    }),
    normalizeConfig: (config: Record<string, any>) => ({ ...config }),
    validate: (config: Record<string, any>): ToolValidationResult => {
      const errors: Record<string, string> = {};
      if (!String(config.broker_url || '').trim()) {
        errors.broker_url = 'Broker URL is required';
      }
      return { valid: Object.keys(errors).length === 0, errors };
    },
    PropertyEditor: MqttToolProperties,
    secretFields: [
      { key: 'username', label: 'MQTT Username' },
      { key: 'password', label: 'MQTT Password' },
    ],
  },
  plc: {
    type: 'plc',
    name: 'PLC',
    category: 'Industrial',
    icon: 'cpu',
    defaultConfig: () => ({
      protocol: 'mc_3e_binary',
      port: 5000,
      timeout_ms: 1000,
      allowed_read_ranges: '',
      allowed_write_ranges: '',
    }),
    normalizeConfig: (config: Record<string, any>) => ({ ...config }),
    validate: (config: Record<string, any>): ToolValidationResult => {
      const errors: Record<string, string> = {};
      if (!String(config.host || '').trim()) errors.host = 'PLC host is required';
      if (!String(config.allowed_read_ranges || '').trim()) errors.allowed_read_ranges = 'At least one read range is required';
      return { valid: Object.keys(errors).length === 0, errors };
    },
    PropertyEditor: PlcToolProperties,
  },
  database: {
    type: 'database',
    name: 'Database',
    category: 'Storage',
    icon: 'database',
    defaultConfig: () => ({
      connection_string: '',
      pool_size: 5,
    }),
    normalizeConfig: (config: Record<string, any>) => ({ ...config }),
    validate: (config: Record<string, any>): ToolValidationResult => {
      const errors: Record<string, string> = {};
      if (!String(config.connection_string || '').trim()) {
        errors.connection_string = 'Connection string is required';
      }
      return { valid: Object.keys(errors).length === 0, errors };
    },
    PropertyEditor: DatabaseToolProperties,
    secretFields: [
      { key: 'connection_string', label: 'Database Credentials Connection String' },
    ],
  },
  storage: {
    type: 'storage',
    name: 'Storage',
    category: 'Storage',
    icon: 'hard-drive',
    defaultConfig: () => ({
      bucket: '',
    }),
    normalizeConfig: (config: Record<string, any>) => ({ ...config }),
    validate: (config: Record<string, any>): ToolValidationResult => {
      const errors: Record<string, string> = {};
      if (!String(config.bucket || '').trim()) {
        errors.bucket = 'Bucket name is required';
      }
      return { valid: Object.keys(errors).length === 0, errors };
    },
    PropertyEditor: StorageToolProperties,
    secretFields: [
      { key: 'access_key', label: 'Storage Access Key' },
      { key: 'secret_key', label: 'Storage Secret Key' },
    ],
  },
  model: {
    type: 'model',
    name: 'Model',
    category: 'AI',
    icon: 'cpu',
    defaultConfig: () => ({
      stage: 'primary',
      task: 'detect',
      // Tracking is opt-in. Detection/OCR does not need nvtracker, and keeping
      // it off avoids spending GPU memory or inheriting tracker instability.
      track: false,
      confidence: 0.5,
      device: 'auto',
    }),
    normalizeConfig: (config: Record<string, any>) => ({
      ...config,
      stage: config.stage || 'primary',
      task: config.task || 'detect',
      track: Boolean(config.track),
      class_names: undefined,
      ...((config.task === 'pose') ? { operate_on: 'full_frame', max_det: Math.min(10, Number(config.max_det) || 10) } : {}),
    }),
    validate: (config: Record<string, any>): ToolValidationResult => {
      const errors: Record<string, string> = {};
      const stage = config.stage || 'primary';
      const task = config.task || 'detect';
      if (stage === 'primary' && task !== 'detect') errors.task = 'The primary model must use detect task.';
      if (stage === 'secondary' && !config.trigger_model) errors.trigger_model = 'Select the primary trigger model.';
      if (stage === 'secondary' && (!Array.isArray(config.trigger_classes) || config.trigger_classes.length === 0)) {
        errors.trigger_classes = 'Enter at least one trigger class.';
      }
      return { valid: Object.keys(errors).length === 0, errors };
    },
    PropertyEditor: ModelToolProperties,
  },
  logs: {
    type: 'logs',
    name: 'Logs',
    category: 'Utility',
    icon: 'file-text',
    defaultConfig: () => ({ level: 'info' }),
    normalizeConfig: (config: Record<string, any>) => ({ ...config }),
    validate: (): ToolValidationResult => ({ valid: true, errors: {} }),
    PropertyEditor: PrimitiveToolsProperties,
  },
  timer: {
    type: 'timer',
    name: 'Timer',
    category: 'Utility',
    icon: 'clock',
    defaultConfig: () => ({ mode: 'interval', default_seconds: 1.0 }),
    normalizeConfig: (config: Record<string, any>) => ({ ...config }),
    validate: (): ToolValidationResult => ({ valid: true, errors: {} }),
    PropertyEditor: PrimitiveToolsProperties,
  },
  variables: {
    type: 'variables',
    name: 'Variables',
    category: 'Utility',
    icon: 'package',
    defaultConfig: () => ({ namespace: 'default' }),
    normalizeConfig: (config: Record<string, any>) => ({ ...config }),
    validate: (): ToolValidationResult => ({ valid: true, errors: {} }),
    PropertyEditor: PrimitiveToolsProperties,
  },
  event: {
    type: 'event',
    name: 'Event Output',
    category: 'Output',
    icon: 'send',
    defaultConfig: () => ({
      event_type: '',
      schema_version: 1,
      output_schema: { type: 'object', properties: {} },
      persistence_mode: 'full_payload',
      retention_days: 30,
    }),
    normalizeConfig: (config: Record<string, any>) => {
      const normalized = { ...config };
      delete normalized.output_schema_text;
      if (normalized.persistence_mode === 'none') delete normalized.retention_days;
      return normalized;
    },
    validate: (config: Record<string, any>): ToolValidationResult => {
      const errors: Record<string, string> = {};
      const eventType = String(config.event_type || '').trim();
      if (!/^[a-z][a-z0-9_.-]{2,127}$/.test(eventType)) {
        errors.event_type = 'Use 3–128 lowercase letters, numbers, dot, underscore, or dash; start with a letter.';
      }
      if (!Number.isInteger(config.schema_version) || config.schema_version < 1) {
        errors.schema_version = 'Schema version must be a positive integer.';
      }
      if (config.output_schema_text || !config.output_schema || Array.isArray(config.output_schema)
        || config.output_schema.type !== 'object') {
        errors.output_schema = 'Enter valid JSON Schema with root type "object".';
      }
      if (!['none', 'full_payload'].includes(config.persistence_mode)) {
        errors.persistence_mode = 'Select a supported persistence mode.';
      }
      if (config.persistence_mode === 'full_payload'
        && (!Number.isInteger(config.retention_days) || config.retention_days < 1 || config.retention_days > 3650)) {
        errors.retention_days = 'Retention must be an integer from 1 to 3650 days.';
      }
      return { valid: Object.keys(errors).length === 0, errors };
    },
    PropertyEditor: EventToolProperties,
  },
};

export function getToolDefinition(toolType: string): ToolDefinition {
  const typeLower = (toolType || '').toLowerCase();

  // Return specific registered definition if found
  if (toolDefinitions[typeLower]) {
    return toolDefinitions[typeLower];
  }

  // Camera fallback matching
  if (typeLower.includes('camera')) {
    return toolDefinitions.camera;
  }

  // Generic fallback definition
  return {
    type: toolType,
    name: toolType,
    category: 'Tool',
    icon: 'tool',
    defaultConfig: () => ({}),
    normalizeConfig: (config: Record<string, any>) => ({ ...config }),
    validate: (config: Record<string, any>, schema?: any): ToolValidationResult => {
      const errors: Record<string, string> = {};
      const required = schema?.required || [];
      for (const key of required) {
        const val = config[key];
        if (val === undefined || val === null || val === '') {
          errors[key] = 'Required';
        }
      }
      return { valid: Object.keys(errors).length === 0, errors };
    },
    PropertyEditor: GenericToolProperties,
  };
}

export function isCameraType(toolType?: string): boolean {
  if (!toolType) return false;
  return toolType.toLowerCase().includes('camera');
}

export function validateToolConfig(toolType: string, config: Record<string, any>, schema?: any): ToolValidationResult {
  const def = getToolDefinition(toolType);
  return def.validate(config, schema);
}

export const DEFAULT_CAMERA_FUNCTIONS = [
  { name: 'capture', label: 'Capture Frame', signature: 'capture(tool_key: str) -> Image', snippet: 'frame = tools.camera.capture("{{tool_key}}")' },
  { name: 'read', label: 'Read Frame', signature: 'read(tool_key: str) -> Image', snippet: 'frame = tools.camera.read("{{tool_key}}")' },
  { name: 'get_zones', label: 'Get Camera Zones', signature: 'get_zones(tool_key: str) -> list[dict]', snippet: 'zones = tools.camera.get_zones("{{tool_key}}")' },
  { name: 'in_zone', label: 'Check Point in Camera Zone', signature: 'in_zone(tool_key: str, zone_name: str, x: float, y: float) -> bool', snippet: 'inside = tools.camera.in_zone("{{tool_key}}", "Zone 1", x, y)' },
  { name: 'filter_by_zone', label: 'Filter Detections by Zone', signature: 'filter_by_zone(tool_key: str, zone_name: str, detections: list) -> list', snippet: 'zone_matches = tools.camera.filter_by_zone("{{tool_key}}", "Zone 1", detections)' },
  { name: 'zone_entries', label: 'Vehicle Zone Entries', signature: 'zone_entries(tool_key: str, zone_name: str, detections: list, classes: list[str]) -> list', snippet: 'entries = tools.camera.zone_entries("{{tool_key}}", "Zone 1", detections, ["car"])' },
];

export const DEFAULT_TOOL_MANIFESTS = [
  {
    type: 'camera',
    name: 'Camera',
    category: 'Input',
    version: '1',
    icon: 'camera',
    functions: DEFAULT_CAMERA_FUNCTIONS,
  },
  {
    type: 'http',
    name: 'HTTP',
    category: 'Network',
    version: '1',
    icon: 'globe',
    functions: [
      { name: 'get', label: 'GET Request', signature: 'get(tool_key: str, path: str, **kwargs) -> Response', snippet: 'resp = tools.http.get("{{tool_key}}", "/path")' },
      { name: 'post', label: 'POST Request', signature: 'post(tool_key: str, path: str, json=None, **kwargs) -> Response', snippet: 'resp = tools.http.post("{{tool_key}}", "/path", json={"key": "value"})' },
    ],
  },
  {
    type: 'logs',
    name: 'Logs',
    category: 'Utility',
    version: '1',
    icon: 'file-text',
    functions: [
      { name: 'info', label: 'Log Info', signature: 'info(message: str, **kwargs)', snippet: 'tools.logs.info("{{message}}")' },
      { name: 'warning', label: 'Log Warning', signature: 'warning(message: str, **kwargs)', snippet: 'tools.logs.warning("{{message}}")' },
      { name: 'error', label: 'Log Error', signature: 'error(message: str, **kwargs)', snippet: 'tools.logs.error("{{message}}")' },
    ],
  },
  {
    type: 'model',
    name: 'Model',
    category: 'AI',
    version: '1',
    icon: 'cpu',
    functions: [
      { name: 'predict', label: 'Run Inference', signature: 'predict(tool_key: str, image: Image, confidence: float = None) -> DetectionResult', snippet: 'result = tools.model.predict("{{tool_key}}", frame)' },
    ],
  },
  {
    type: 'mqtt',
    name: 'MQTT',
    category: 'Network',
    version: '1',
    icon: 'radio',
    functions: [
      { name: 'publish', label: 'Publish Message', signature: 'publish(tool_key: str, topic: str, payload: any, qos: int = 0)', snippet: 'tools.mqtt.publish("{{tool_key}}", "{{topic}}", payload)' },
      { name: 'subscribe', label: 'Subscribe Topic', signature: 'subscribe(tool_key: str, topic: str) -> Message', snippet: 'msg = tools.mqtt.subscribe("{{tool_key}}", "{{topic}}")' },
    ],
  },
  {
    type: 'plc',
    name: 'PLC',
    category: 'Industrial',
    version: '1',
    icon: 'cpu',
    functions: [
      { name: 'read_words', label: 'Read Words', signature: 'read_words(tool_key: str, device: str, count: int = 1) -> list[int]', snippet: 'values = tools.plc.read_words("{{tool_key}}", "D100", 1)' },
      { name: 'write_words', label: 'Write Words', signature: 'write_words(tool_key: str, device: str, values: list[int])', snippet: 'tools.plc.write_words("{{tool_key}}", "D100", [value])' },
      { name: 'read_bits', label: 'Read Bits', signature: 'read_bits(tool_key: str, device: str, count: int = 1) -> list[bool]', snippet: 'bits = tools.plc.read_bits("{{tool_key}}", "M100", 1)' },
      { name: 'write_bits', label: 'Write Bits', signature: 'write_bits(tool_key: str, device: str, values: list[bool])', snippet: 'tools.plc.write_bits("{{tool_key}}", "M100", [True])' },
    ],
  },
  {
    type: 'database',
    name: 'Database',
    category: 'Storage',
    version: '1',
    icon: 'database',
    functions: [
      { name: 'query', label: 'Execute Query', signature: 'query(tool_key: str, sql: str, params: list = None) -> list[dict]', snippet: 'rows = tools.database.query("{{tool_key}}", "SELECT * FROM table WHERE id = %s", [id])' },
      { name: 'execute', label: 'Execute Statement', signature: 'execute(tool_key: str, sql: str, params: list = None) -> int', snippet: 'count = tools.database.execute("{{tool_key}}", "INSERT INTO ...", [...])' },
    ],
  },
  {
    type: 'storage',
    name: 'Storage',
    category: 'Storage',
    version: '1',
    icon: 'hard-drive',
    functions: [
      { name: 'upload', label: 'Upload File', signature: 'upload(tool_key: str, key: str, data: bytes, content_type: str = None) -> str', snippet: 'url = tools.storage.upload("{{tool_key}}", "path/to/file.jpg", image_bytes)' },
      { name: 'download', label: 'Download File', signature: 'download(tool_key: str, key: str) -> bytes', snippet: 'data = tools.storage.download("{{tool_key}}", "path/to/file.jpg")' },
    ],
  },
  {
    type: 'event',
    name: 'Event Output',
    category: 'Output',
    version: '1',
    icon: 'send',
    config_schema: {
      type: 'object',
      required: ['event_type', 'schema_version', 'output_schema', 'persistence_mode'],
    },
    functions: [
      { name: 'emit', label: 'Emit Event', signature: 'emit(tool_key: str, payload: dict) -> str', snippet: 'event_id = tools.event.emit("{{tool_key}}", payload)' },
    ],
  },
  {
    type: 'timer',
    name: 'Timer',
    category: 'Utility',
    version: '1',
    icon: 'clock',
    functions: [
      { name: 'sleep', label: 'Sleep', signature: 'sleep(tool_key: str, seconds: float)', snippet: 'tools.timer.sleep("{{tool_key}}", 1.0)' },
      { name: 'now', label: 'Current Time', signature: 'now(tool_key: str) -> datetime', snippet: 'ts = tools.timer.now("{{tool_key}}")' },
    ],
  },
  {
    type: 'variables',
    name: 'Variables',
    category: 'Utility',
    version: '1',
    icon: 'package',
    functions: [
      { name: 'get', label: 'Get Variable', signature: 'get(tool_key: str, name: str, default=None) -> any', snippet: 'val = tools.variables.get("{{tool_key}}", "{{name}}")' },
      { name: 'set', label: 'Set Variable', signature: 'set(tool_key: str, name: str, value: any)', snippet: 'tools.variables.set("{{tool_key}}", "{{name}}", value)' },
    ],
  },
];

export function ensureCameraZoneFunctions(manifests: any[]): any[] {
  const safeList = Array.isArray(manifests) && manifests.length > 0 ? manifests : DEFAULT_TOOL_MANIFESTS;
  return safeList.map((manifest) => {
    if (manifest.type === 'camera') {
      const existingFnNames = new Set((manifest.functions || []).map((f: any) => f.name));
      const missingFns = DEFAULT_CAMERA_FUNCTIONS.filter((f) => !existingFnNames.has(f.name));
      return {
        ...manifest,
        functions: [...(manifest.functions || []), ...missingFns],
      };
    }
    return manifest;
  });
}
