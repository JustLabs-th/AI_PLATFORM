import assert from "node:assert/strict";
import test from "node:test";
import { canSaveSetting, groupSettings, sourceLabel, type PlatformSetting } from "./adminSettingsApi";

const base: PlatformSetting = {
  key: "logic_generator.model",
  group: "Logic generator",
  label: "Model",
  help: "",
  kind: "text",
  secret: false,
  configured: true,
  value: "llama/qwen3.8-27b",
  source: "environment",
};

test("an unchanged or empty draft is not worth saving", () => {
  assert.equal(canSaveSetting(base, "llama/qwen3.8-27b"), false);
  assert.equal(canSaveSetting(base, "  llama/qwen3.8-27b  "), false);
  assert.equal(canSaveSetting(base, "   "), false);
  assert.equal(canSaveSetting(base, "other"), true);
});

test("a secret is saved whenever something is typed, because its value is never shown", () => {
  const secret: PlatformSetting = { ...base, key: "logic_generator.api_key", kind: "secret", secret: true, value: "" };
  assert.equal(canSaveSetting(secret, ""), false);
  assert.equal(canSaveSetting(secret, "gw_new_key"), true);
});

test("settings are grouped in the order the server sent them", () => {
  const groups = groupSettings([
    { ...base, key: "a", group: "One" },
    { ...base, key: "b", group: "Two" },
    { ...base, key: "c", group: "One" },
  ]);
  assert.deepEqual(
    groups.map((g) => [g.group, g.items.map((i) => i.key)]),
    [
      ["One", ["a", "c"]],
      ["Two", ["b"]],
    ],
  );
});

test("every source has a plain label", () => {
  assert.equal(sourceLabel("database"), "Set here");
  assert.equal(sourceLabel("environment"), "From server environment");
  assert.equal(sourceLabel("default"), "Built-in default");
  assert.equal(sourceLabel(""), "Not set");
});
