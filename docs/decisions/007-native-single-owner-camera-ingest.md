# ADR 007: Native single-owner camera ingest

- Status: Accepted
- Date: 2026-08-31

## Context

Opening one camera independently for configuration, preview, inference, and evidence duplicates
decode/network work. Hikrobot MVS cameras use exclusive access; the earlier embedded-Python preview
and apply processes raced and returned `MV_E_ACCESS_DENIED` (`0x80000203`).

## Decision

`ai-edge-ingest-manager` is the acquisition owner for cameras used by the runtime. The Go Edge Agent
supervises it and exchanges NDJSON commands/events over stdin/stdout. Preview, inference, zones, and
evidence branch from shared frames. GigE configuration uses native MVS C APIs behind a soft
`HAVE_MVS` build guard; no embedded Python process may open the MVS device. WebRTC carries preview
media directly between Edge and browser while Go relays SDP/ICE.

## Reason

A single owner removes exclusive-handle races, reduces duplicated capture/decode work, and gives the
runtime one place to coordinate lifecycle, backoff, and branch isolation.

## Consequences

- Camera operations must be serialized or applied through the existing owner.
- A new preview/evidence feature must attach a branch; it must not open the same physical source in
  a second long-lived process.
- Go/native NDJSON changes require correlation IDs, compatibility handling, and tests on both sides.
- Portable builds remain possible without the proprietary MVS SDK, but full validation requires a
  compatible Jetson/camera.
- Failure of a branch should not tear down acquisition; structured branch recovery is still needed.

## Alternatives considered

- Spawn vendor Python bindings per request: rejected due to handle races and process overhead.
- Proxy camera media through AI Service: rejected because it violates the Edge media boundary and
  adds central bandwidth/latency.
- Open one source per consumer: rejected due to camera limits and duplicated decode/network load.
