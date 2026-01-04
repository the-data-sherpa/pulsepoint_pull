#!/usr/bin/env node

/**
 * Standalone PulsePoint Data Pull
 * 
 * This is a standalone replication of the PulsePoint data pull functionality.
 * It fetches encrypted incident data from PulsePoint API, decrypts it, and returns the results.
 */

const { createHash, createDecipheriv } = require('crypto');

// Configuration constants
const HASH_PASSWORD = 'tombrady5rings';
const PULSEPOINT_AGENCY_ID = 'EMS1681';
const MIN_FETCH_INTERVAL_MS = 15000; // 15 seconds minimum between fetches
const REQUEST_TIMEOUT_MS = 10000; // 10 second timeout

// In-memory lock to prevent concurrent PulsePoint fetches
let isPulsepointFetchInProgress = false;
let lastFetchTime = 0;

// Types matching PulsePoint API structure
/**
 * @typedef {Object} PulsePointUnit
 * @property {string} UnitID
 * @property {string} PulsePointDispatchStatus
 * @property {string} [TimeDispatched]
 * @property {string} [TimeAcknowledged]
 * @property {string} [TimeEnroute]
 * @property {string} [TimeOnScene]
 */

/**
 * @typedef {Object} PulsePointIncident
 * @property {string} PulsePointIncidentID
 * @property {string} PulsePointIncidentCallType
 * @property {string} FullDisplayAddress
 * @property {string} [CrossStreet1]
 * @property {string} [CrossStreet2]
 * @property {number} Latitude
 * @property {number} Longitude
 * @property {string} TimeCallOpened
 * @property {string} [TimeCallClosed]
 * @property {PulsePointUnit[]} [Unit]
 * @property {string} AgencyID
 * @property {string} [CallNumber]
 * @property {string} [Priority]
 * @property {string} [Description]
 */

/**
 * @typedef {Object} APIData
 * @property {string} ct - Cipher text (base64)
 * @property {string} iv - Initialization vector (hex)
 * @property {string} s - Salt (hex)
 */

/**
 * Decrypt PulsePoint API response
 * @param {APIData} data - Encrypted API response data
 * @returns {any} Decrypted JSON data
 */
function decodeJson(data) {
  const cipherText = Buffer.from(data.ct, 'base64');
  const initVector = Buffer.from(data.iv, 'hex');
  const salt = Buffer.from(data.s, 'hex');

  let hash = createHash('md5');
  let intermediateHash = null;
  let key = Buffer.alloc(0);

  while (key.length < 32) {
    if (intermediateHash) hash.update(intermediateHash);
    hash.update(HASH_PASSWORD);
    hash.update(salt);
    intermediateHash = hash.digest();
    hash = createHash('md5');
    key = Buffer.concat([key, intermediateHash]);
  }

  const decipher = createDecipheriv('aes-256-cbc', key, initVector);
  let output = decipher.update(cipherText);
  output = Buffer.concat([output, decipher.final()]);
  let result = output.toString().slice(1, -1);
  result = result.replace(/\\"/g, '"').replace(/\n/g, '');

  try {
    return JSON.parse(result);
  } catch (error) {
    console.error('Failed to parse JSON:', error);
    throw new Error('Failed to parse response data');
  }
}

/**
 * Fetch incidents from PulsePoint API
 * @param {Object} options - Fetch options
 * @param {boolean} [options.bypassRateLimit=false] - Bypass rate limiting check
 * @param {boolean} [options.bypassLock=false] - Bypass concurrent fetch lock
 * @returns {Promise<Object>} Fetch result with decrypted data
 */
async function fetchFromPulsePoint(options = {}) {
  const { bypassRateLimit = false, bypassLock = false } = options;

  // Check if a fetch is already in progress
  if (!bypassLock && isPulsepointFetchInProgress) {
    console.log('PulsePoint fetch already in progress, skipping this run');
    return { 
      skipped: true, 
      reason: 'concurrent_fetch_in_progress' 
    };
  }

  // Check if we fetched too recently (minimum 15 seconds between fetches)
  if (!bypassRateLimit) {
    const timeSinceLastFetch = Date.now() - lastFetchTime;
    if (timeSinceLastFetch < MIN_FETCH_INTERVAL_MS) {
      console.log(
        `PulsePoint fetch too soon (${timeSinceLastFetch}ms since last), skipping`
      );
      return { 
        skipped: true, 
        reason: 'rate_limit', 
        timeSinceLastFetch 
      };
    }
  }

  // Set lock
  if (!bypassLock) {
    isPulsepointFetchInProgress = true;
  }
  lastFetchTime = Date.now();

  try {
    // Try the incidents resource first
    let response;
    let endpointUsed = '';

    try {
      console.log('Attempting to fetch from PulsePoint API v1...');
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      response = await fetch(
        'https://api.pulsepoint.org/v1/webapp?' + 
        new URLSearchParams({
          resource: 'incidents',
          agencyid: PULSEPOINT_AGENCY_ID,
        }),
        {
          headers: {
            'Accept': 'application/json, text/plain, */*',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Referer': 'https://web.pulsepoint.org/',
            'Cache-Control': 'no-cache',
            'Pragma': 'no-cache',
          },
          signal: controller.signal,
        }
      );

      clearTimeout(timeoutId);
      endpointUsed = 'incidents';
      console.log(`PulsePoint API v1 response status: ${response.status}`);
    } catch (error) {
      console.log('PulsePoint API v1 failed, trying fallback endpoint...', error);
      // Fallback to original endpoint
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

        response = await fetch(
          'https://web.pulsepoint.org/DB/giba.php?' + 
          new URLSearchParams({
            agency_id: PULSEPOINT_AGENCY_ID,
          }),
          {
            headers: {
              'Accept': 'application/json, text/plain, */*',
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
              'Referer': 'https://web.pulsepoint.org/',
              'Cache-Control': 'no-cache',
              'Pragma': 'no-cache',
            },
            signal: controller.signal,
          }
        );

        clearTimeout(timeoutId);
        endpointUsed = 'original';
        console.log(`PulsePoint fallback response status: ${response.status}`);
      } catch (fallbackError) {
        console.error('Both PulsePoint endpoints failed:', { 
          primary: error, 
          fallback: fallbackError 
        });
        throw new Error(
          `Both PulsePoint endpoints failed. Primary: ${error}. Fallback: ${fallbackError}`
        );
      }
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => 'Unable to read error response');
      throw new Error(`HTTP error! status: ${response.status}, response: ${errorText}`);
    }

    let encryptedData;
    try {
      encryptedData = await response.json();
      console.log('Successfully received encrypted data from PulsePoint');
    } catch (jsonError) {
      throw new Error(`Failed to parse JSON response: ${jsonError}`);
    }

    let decryptedData;
    try {
      decryptedData = decodeJson(encryptedData);
      console.log('Successfully decrypted PulsePoint data');
    } catch (decryptError) {
      throw new Error(`Failed to decrypt PulsePoint data: ${decryptError}`);
    }

    const activeIncidentsCount = decryptedData?.incidents?.active?.length || 0;
    const closedIncidentsCount = decryptedData?.incidents?.closed?.length || 0;

    console.log(
      `PulsePoint fetch complete: ${activeIncidentsCount} active incidents, ` +
      `${closedIncidentsCount} closed incidents, endpoint: ${endpointUsed}`
    );

    return {
      success: true,
      endpointUsed,
      timestamp: new Date().toISOString(),
      encryptedData, // Raw encrypted data
      decryptedData, // Decrypted data
      activeIncidents: activeIncidentsCount,
      closedIncidents: closedIncidentsCount,
    };
  } catch (error) {
    console.error('Error fetching from PulsePoint:', error);
    throw error;
  } finally {
    // Always release the lock, even if there's an error
    if (!bypassLock) {
      isPulsepointFetchInProgress = false;
      console.log('PulsePoint fetch lock released');
    }
  }
}

// Export for use as a module
module.exports = {
  fetchFromPulsePoint,
  decodeJson,
  PULSEPOINT_AGENCY_ID,
  HASH_PASSWORD,
};

// If run directly as a script, execute the fetch
if (require.main === module) {
  fetchFromPulsePoint()
    .then((result) => {
      if (result.skipped) {
        console.log('Fetch skipped:', result);
        process.exit(0);
      } else {
        console.log('\n=== Fetch Results ===');
        console.log(`Endpoint: ${result.endpointUsed}`);
        console.log(`Timestamp: ${result.timestamp}`);
        console.log(`Active Incidents: ${result.activeIncidents}`);
        console.log(`Closed Incidents: ${result.closedIncidents}`);
        console.log('\n=== Decrypted Data (first 500 chars) ===');
        console.log(JSON.stringify(result.decryptedData, null, 2).substring(0, 500) + '...');
        process.exit(0);
      }
    })
    .catch((error) => {
      console.error('Fatal error:', error);
      process.exit(1);
    });
}
