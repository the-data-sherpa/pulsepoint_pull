# PulsePoint Data Pull

This is a standalone replication of the PulsePoint data pull functionality from the main project.

## Overview

This module fetches encrypted incident data from the PulsePoint API, decrypts it using AES-256-CBC decryption, and returns the decrypted JSON data.

## Features

- Fetches from PulsePoint API with automatic fallback to legacy endpoint
- Decrypts encrypted API responses
- Rate limiting (15 second minimum between fetches)
- Concurrent fetch protection (lock mechanism)
- 10 second request timeout
- Can be used as a module or run directly as a script

## Usage

### As a standalone script

```bash
node pulsepoint-pull.js
# or
npm start
# or
npm run pull
```

### As a module

```javascript
const { fetchFromPulsePoint } = require('./pulsepoint-pull');

// Basic usage
const result = await fetchFromPulsePoint();

// Bypass rate limiting (for testing)
const result = await fetchFromPulsePoint({ bypassRateLimit: true });

// Bypass concurrent lock (for testing)
const result = await fetchFromPulsePoint({ bypassLock: true });
```

## Configuration

The following constants are defined in the code:

- `PULSEPOINT_AGENCY_ID`: `'EMS1681'` - The PulsePoint agency ID
- `HASH_PASSWORD`: `'tombrady5rings'` - Password used for decryption
- `MIN_FETCH_INTERVAL_MS`: `15000` - Minimum time between fetches (15 seconds)
- `REQUEST_TIMEOUT_MS`: `10000` - Request timeout (10 seconds)

## API Endpoints

The code tries two endpoints in order:

1. **Primary**: `https://api.pulsepoint.org/v1/webapp?resource=incidents&agencyid=EMS1681`
2. **Fallback**: `https://web.pulsepoint.org/DB/giba.php?agency_id=EMS1681`

## Response Format

The function returns an object with:

```javascript
{
  success: true,
  endpointUsed: 'incidents' | 'original',
  timestamp: '2025-01-15T10:30:00.000Z',
  encryptedData: { ct: '...', iv: '...', s: '...' },
  decryptedData: {
    incidents: {
      active: [...],
      closed: [...]
    }
  },
  activeIncidents: 5,
  closedIncidents: 10
}
```

If the fetch is skipped (rate limited or concurrent), it returns:

```javascript
{
  skipped: true,
  reason: 'concurrent_fetch_in_progress' | 'rate_limit',
  timeSinceLastFetch: 5000 // if rate_limit
}
```

## Requirements

- Node.js 18.0.0 or higher
- No external dependencies (uses only Node.js built-in modules)

## Notes

- This is a replication of the functionality from `convex/incidentsActions.ts` and `app/api/test/pulsepoint/route.ts`
- The decryption algorithm uses MD5 hashing with a password and salt to derive the AES-256-CBC key
- The code includes rate limiting and concurrent fetch protection to prevent API abuse
