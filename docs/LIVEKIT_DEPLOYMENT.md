# FIRST CLASS LIVE — LiveKit Deployment & Infrastructure Guide

This guide describes how to deploy the **LiveKit** real-time media infrastructure for **FIRST CLASS LIVE — Native Virtual Classroom**, while keeping the FIRST CLASS web application and Express backend on Cloud Run.

## 1. Why LiveKit runs separately from Cloud Run

Google Cloud Run routes HTTP/HTTPS/WebSocket traffic over a single TCP port per container and scales statelessly. A WebRTC Selective Forwarding Unit (SFU) like LiveKit requires:

- Direct public **UDP port ranges** (`50000–60000/udp`) for low-latency audio/video media.
- Direct **TCP fallback** (`7881/tcp`) and **TURN/TLS** (`3478/udp`, `5349/tcp`) for students behind strict campus or mobile firewalls.
- Sticky, low-jitter in-memory media routing per room.

Keep the FIRST CLASS React frontend + Express API (`server.ts`) on Cloud Run, and run **LiveKit Server** on either:

1. **Self-hosted Linux VM / VPS (Preferred)** — e.g., GCP Compute Engine, DigitalOcean, Hetzner, or AWS EC2 with a static public IP and DNS record (e.g., `live.yourdomain.com`).
2. **LiveKit Cloud** — Same exact SDK, API routes, and environment variables for instant staging/testing before moving to self-hosted.

---

## 2. Environment Variables (Express Backend Only)

Set these in the server runtime environment (never prefix with `VITE_`, never expose to the browser):

| Variable | Required | Description |
| :--- | :---: | :--- |
| `LIVEKIT_URL` | Yes | Public WebSocket URL of LiveKit Server, e.g. `wss://live.yourdomain.com` |
| `LIVEKIT_API_KEY` | Yes | LiveKit server API key |
| `LIVEKIT_API_SECRET` | Yes | LiveKit server API secret (used for room tokens and webhook verification) |
| `LIVEKIT_WEBHOOK_SECRET` | No | Optional separate webhook secret (falls back to `LIVEKIT_API_SECRET`) |
| `LIVE_ATTENDANCE_DIR` | No | Directory for durable server-side join/leave/rejoin attendance JSONL logs (default: `./live_attendance_storage`) |

The backend returns `configured: false` at `GET /api/live/status` when `LIVEKIT_URL`, `LIVEKIT_API_KEY`, or `LIVEKIT_API_SECRET` is missing. In that state, the UI displays an honest **Infrastructure not configured** state and never simulates fake video tiles.

---

## 3. Firewall Ports (Self-Hosted VM)

Open these inbound ports on your VPS firewall / cloud security group:

| Port / Range | Protocol | Purpose |
| :--- | :--- | :--- |
| `80` | TCP | Let's Encrypt HTTP-01 challenge (Caddy) |
| `443` | TCP | HTTPS/WSS signaling (`live.yourdomain.com`) & TURN/TLS |
| `7881` | TCP | WebRTC ICE/TCP fallback |
| `3478` | UDP | Built-in TURN/STUN UDP |
| `5349` | TCP | Built-in TURN/TLS |
| `50000–60000` | UDP | WebRTC RTP/RTCP media streams |

---

## 4. Minimal Self-Hosted Docker Compose

Create `livekit.yaml` on the VM (replace placeholders with generated secrets):

```yaml
port: 7880
rtc:
  tcp_port: 7881
  port_range_start: 50000
  port_range_end: 60000
  use_external_ip: true
turn:
  enabled: true
  domain: turn.yourdomain.com
  tls_port: 5349
  udp_port: 3478
keys:
  YOUR_LIVEKIT_API_KEY: YOUR_LIVEKIT_API_SECRET
webhook:
  api_key: YOUR_LIVEKIT_API_KEY
  urls:
    - https://YOUR_FIRST_CLASS_APP_URL/api/live/webhooks/livekit
logging:
  level: info
```

Run LiveKit with host networking (`network_mode: host`) behind Caddy for automatic TLS certificates:

```yaml
services:
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile
      - caddy_data:/data
  livekit:
    image: livekit/livekit-server:latest
    restart: unless-stopped
    network_mode: host
    command: --config /etc/livekit.yaml
    volumes:
      - ./livekit.yaml:/etc/livekit.yaml:ro
volumes:
  caddy_data:
```

`Caddyfile`:

```
live.yourdomain.com {
  reverse_proxy 127.0.0.1:7880
}
```

---

## 5. Webhook Security & Attendance Architecture

- LiveKit sends signed events (`room_started`, `room_finished`, `participant_joined`, `participant_left`) to:
  `POST https://<APP_URL>/api/live/webhooks/livekit`
- Express verifies the `Authorization` JWT signature via LiveKit's `WebhookReceiver` using the server API key & secret (or `LIVEKIT_WEBHOOK_SECRET`). Invalid signatures are rejected with HTTP `401`.
- Attendance events are deduplicated and merged per `(cohortId, sessionId, userId)` in the server-side attendance ledger (`server/liveStore.ts`), handling multi-tab connections and temporary disconnections/rejoins cleanly.
- **Note on Firestore writes:** Because the current deployment runs without `firebase-admin` service-account IAM write privileges, server-side webhook events write to `server/liveStore.ts` rather than directly to Firestore. Coaches/Admins view the verified live ledger in real time and can sync verified attendance summaries into `cohorts/{cohortId}/liveSessions/{sessionId}/attendance/{userId}` with one click. When migrating to a user-owned GCP project with `firebase-admin` or PostgreSQL, swap `server/liveStore.ts` for direct DB writes with no frontend changes.

---

## 6. Low-Bandwidth & Mobile Guidance

- Students can join **audio-only** and keep video off by default on constrained networks.
- LiveKit adaptive streaming and simulcast automatically downgrade subscribed video layers when bandwidth drops while preserving audio.
- Temporary network drops trigger automatic reconnection without duplicating attendance entries.

---

## 7. Future Capabilities (Not Yet Provisioned)

- **Class Recording & Playback:** Requires **LiveKit Egress** (separate container/service with Chromium + FFmpeg) writing to a private object-storage bucket (S3 or GCS) with signed time-limited playback URLs. Never expose private recordings via public URLs.
- **Breakout Rooms / AI Summaries / Whiteboards:** Designed as future additive layers once core live classes and optional Egress are operational.

---

## 8. Estimated Costs & Scaling

| Scale | Recommended Setup | Typical Monthly Cost |
| :--- | :--- | :--- |
| Pilot / Dev (≤ 50 concurrent) | LiveKit Cloud Free/Ship tier OR 1× 2 vCPU / 4 GB VPS | $0 – $25/mo + egress |
| Growing cohorts (50–250 concurrent) | 1× 4 vCPU / 8 GB VPS + Redis | $40 – $90/mo + egress |
| Multi-region / 500+ concurrent | Clustered LiveKit + Redis + dedicated TURN nodes | $200+/mo + egress |

Bandwidth egress is the dominant variable cost for video. Encouraging audio-only participation and limiting active video publishers keeps egress modest for large classes.
